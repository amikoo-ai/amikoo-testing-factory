import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import type { Page } from '@playwright/test';
import { DomService, DOMElementNode, DOMTextNode } from './dom-service.js';
import { MAX_TEXT_NODES_VISITED } from './dom-service.js';
import type { DomTreeStats } from './dom-service.js';

// Bundled to CJS: __dirname is the dist folder.
const _currentDir = __dirname;

export interface ExtractionResult {
  jsonPath: string;
  screenshotPath: string;
  plainScreenshotPath: string;
  outputDir: string;
  stats: ExtractionStats;
}

export interface ExtractionStats extends DomTreeStats {
  // elements written to dom_elements.json
  elements: number;
  // interactive and reference elements left out by MAX_ELEMENTS (their boxes are still numbered in
  // failure_screenshot.png, but they are missing from dom_elements.json)
  elementsOmitted: number;
}

// The most elements dom_elements.json holds. Past it the list is cut, and the capture says so.
const MAX_ELEMENTS = 250;

export interface ExtractionOptions {
  // Budget for the in-page DOM walk, in ms (0 = none). See BuildDomTreeArgs.deadlineMs.
  walkDeadlineMs?: number;
  // Polled between steps; once it returns true the extraction stops at the next step boundary
  // (throws CaptureStoppedError) so an abandoned capture never keeps writing files.
  shouldStop?: () => boolean;
}

export class CaptureStoppedError extends Error {
  constructor() {
    super('capture stopped: budget exhausted');
    this.name = 'CaptureStoppedError';
  }
}

// Elements processed between yields to the event loop. Processing is synchronous, and a test
// worker whose event loop never turns cannot fire Playwright's test or teardown timeouts.
const YIELD_EVERY = 50;
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

interface ProcessedElement {
  tag: string;
  attributes: Record<string, string>;
  content: string;
  children_tags: string[];
  coords: Coordinates;
  selector: string;
  highlight_index: number;
  type: string;
  is_interactive: boolean;
  is_reference: boolean;
}

interface Coordinates {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

// extractAndSaveElements
// Walks the live page with buildDomTree (which draws numbered boxes on the interactive elements),
// saves the marked screenshot and the element list whose highlight_index matches those numbers,
// removes the boxes, then saves a plain screenshot. One output, the page as it is.
export async function extractAndSaveElements(
  page: Page,
  outputDir: string,
  options: ExtractionOptions = {}
): Promise<ExtractionResult> {
  const checkStop = () => {
    if (options.shouldStop?.()) throw new CaptureStoppedError();
  };
  try {
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });

    // dist/capture.cjs sits next to dist/buildDomTree.js
    const jsCode = readFileSync(join(_currentDir, 'buildDomTree.js'), 'utf8');

    const domService = new DomService();
    const { selectorMap, stats } = await domService.buildDomTree(page, jsCode, {
      highlightElements: true,
      focusElement: -1,
      viewportExpansion: -1,
      debugMode: false,
      deadlineMs: options.walkDeadlineMs ?? 0,
    });
    checkStop();

    const elements = Object.fromEntries(
      Object.entries(selectorMap).sort(([a], [b]) => parseInt(a) - parseInt(b))
    );
    const { processed: processedElements, omitted } = await processFilteredElements(filterElements(elements), MAX_ELEMENTS, checkStop);
    checkStop();

    const screenshotPath = join(outputDir, 'failure_screenshot.png');
    await page.screenshot({ path: screenshotPath, fullPage: false });

    const jsonPath = join(outputDir, 'dom_elements.json');
    writeFileSync(jsonPath, JSON.stringify({
      metadata: {
        timestamp: new Date().toISOString(),
        url: page.url(),
        total_elements: processedElements.length,
        interactive_elements: processedElements.filter(e => e.is_interactive).length,
        reference_elements: processedElements.filter(e => e.is_reference).length,
        screenshot: 'failure_screenshot.png',
        // true when elements are missing from this list: the page walk ran out of time
        // (walk_truncated), or the page had more than element_limit elements (elements_omitted)
        truncated: stats.truncated || omitted > 0,
        walk_truncated: stats.truncated,
        elements_omitted: omitted,
        element_limit: MAX_ELEMENTS,
      },
      elements: processedElements,
    }, null, 2));

    // Remove the overlay and its listeners, so the page (and the trace) is left as it was.
    await withTimeout(
      page.evaluate(() => (window as unknown as { amikooCleanupHighlights?: () => void }).amikooCleanupHighlights?.()),
      1_000
    ).catch(() => {});
    checkStop();

    const plainScreenshotPath = join(outputDir, 'failure_screenshot_plain.png');
    await page.screenshot({ path: plainScreenshotPath, fullPage: false }).catch(() => {});

    return { jsonPath, screenshotPath, plainScreenshotPath, outputDir, stats: { ...stats, elements: processedElements.length, elementsOmitted: omitted } };
  } catch (error) {
    if (!(error instanceof CaptureStoppedError) && !options.shouldStop?.()) console.error('[amikoo-capture] DOM extractor error:', error);
    throw error;
  }
}

function filterElements(elements: Record<string, DOMElementNode>): Record<string, DOMElementNode> {
  const filtered: Record<string, DOMElementNode> = {};

  for (const [idx, elem] of Object.entries(elements)) {
    const isInteractive = elem.is_interactive;
    const isReference = elem.is_reference;

    if (isInteractive || isReference) {
      filtered[idx] = elem;
    }
  }

  return filtered;
}

async function processFilteredElements(
  elements: Record<string, DOMElementNode>,
  maxElements = MAX_ELEMENTS,
  checkStop: () => void = () => {}
): Promise<{ processed: ProcessedElement[]; omitted: number }> {
  // Choose the elements first, so the costly text extraction below runs for at most maxElements.
  const selected: Array<[string, DOMElementNode]> = [];
  let omitted = 0;
  for (const [index, el] of Object.entries(elements)) {
    const tag = (el.tag_name || '').toLowerCase();
    if (tag === 'script' || tag === 'style') continue;
    if (selected.length < maxElements) selected.push([index, el]);
    else omitted++;
  }

  const allProcessed: ProcessedElement[] = [];
  let sinceYield = 0;

  for (const [index, el] of selected) {
    if (++sinceYield >= YIELD_EVERY) {
      sinceYield = 0;
      await yieldToEventLoop();
      checkStop();
    }
    try {
      const tag = el.tag_name.toLowerCase();

      const isInteractive = el.is_interactive;
      const isReference = el.is_reference;
      const attributes = el.attributes || {};
      const mainText = el.get_meaningful_text().trim();
      const selector = el.css_selector;
      const nearText = getTextNearNode(parseInt(index), elements).trim();

      let fullText = mainText;
      if (nearText && mainText && nearText.toLowerCase() !== mainText.toLowerCase()) {
        fullText = `${mainText} ${nearText}`.trim();
      } else if (!mainText && nearText) {
        fullText = nearText;
      }

      const coords = el.page_coordinates || {};
      const elementType = isInteractive ? 'interactive' : 'reference';

      const childrenTags = (el.childrenTags && el.childrenTags.length > 0)
        ? el.childrenTags
        : el.children
            .filter(child => (child as DOMElementNode).tag_name)
            .map(child => (child as DOMElementNode).tag_name.toLowerCase());

      const elementData: ProcessedElement = {
        tag: tag,
        attributes: attributes,
        content: fullText,
        children_tags: childrenTags,
        coords: coords as Coordinates,
        selector: selector,
        highlight_index: parseInt(index),
        type: elementType,
        is_interactive: isInteractive,
        is_reference: isReference
      };


      allProcessed.push(elementData);

    } catch (error) {
      console.error(`[DOM Extractor] Error processing element ${index}:`, error);
      continue;
    }
  }

  return { processed: allProcessed, omitted };
}

function getTextNearNode(index: number, selectorMap: Record<string, DOMElementNode>, maxLookback = 1): string {
  const node = selectorMap[index];
  if (!node || !node.parent) return '';

  const tag = node.tag_name.toLowerCase();
  const attrs = node.attributes || {};

  if (tag === 'input') {
    for (const attr of ['placeholder', 'value', 'aria-label', 'title', 'alt', 'name']) {
      if (attrs[attr]) {
        return cleanText(attrs[attr]);
      }
    }
    return '';
  }

  const textVal = node.get_meaningful_text().trim();
  if (textVal) {
    return cleanText(textVal);
  }

  for (const child of node.children) {
    if (!(child instanceof DOMElementNode)) continue;
    const ctag = child.tag_name.toLowerCase();
    const cattrs = child.attributes || {};

    if (ctag === 'input') {
      for (const attr of ['placeholder', 'value', 'aria-label', 'title', 'alt', 'name']) {
        if (cattrs[attr]) {
          return cleanText(cattrs[attr]);
        }
      }
      continue;
    }

    const ctext = child.get_all_children_text ? child.get_all_children_text(-1) : '';
    if (ctext) {
      return cleanText(ctext);
    }
  }

  if (node.parent && node.parent.children) {
    const siblings = node.parent.children;
    const idx = siblings.indexOf(node);

    if (idx !== -1) {
      for (let i = idx - 1; i >= Math.max(0, idx - maxLookback); i--) {
        const sib = siblings[i];
        if (!(sib instanceof DOMElementNode)) continue;

        const stag = sib.tag_name.toLowerCase();
        const sattrs = sib.attributes || {};

        if (stag === 'input') {
          for (const attr of ['placeholder', 'value', 'aria-label', 'title', 'alt', 'name']) {
            if (sattrs[attr]) {
              return cleanText(sattrs[attr]);
            }
          }
          continue;
        }

        const stext = sib.get_all_children_text ? sib.get_all_children_text(-1) : '';
        if (stext) {
          return cleanText(stext);
        }
      }
    }
  }

  const deepText = findDeepInputText(node);
  if (deepText) return deepText;

  return '';
}

function findDeepInputText(node: DOMElementNode | DOMTextNode, budget = { visited: 0 }): string {
  if (++budget.visited > MAX_TEXT_NODES_VISITED) return '';
  if (node instanceof DOMElementNode && node.tag_name && node.tag_name.toLowerCase() === 'input') {
    const attrs = node.attributes || {};
    for (const attr of ['placeholder', 'value', 'aria-label', 'title', 'alt', 'name']) {
      if (attrs[attr]) {
        return cleanText(attrs[attr]);
      }
    }
  }

  if (node instanceof DOMElementNode) {
    for (const child of node.children || []) {
      const result = findDeepInputText(child, budget);
      if (result) return result;
      if (budget.visited > MAX_TEXT_NODES_VISITED) break;
    }
  }

  return '';
}

function cleanText(text: string): string {
  if (!text) return '';

  const parts = text.split(/\s+/);
  const mid = Math.floor(parts.length / 2);

  if (parts.length > 1) {
    const firstHalf = parts.slice(0, mid);
    const secondHalf = parts.slice(mid);

    if (firstHalf.length === secondHalf.length &&
        firstHalf.every((val, i) => val === secondHalf[i])) {
      return firstHalf.join(' ');
    }
  }

  return parts.join(' ');
}
