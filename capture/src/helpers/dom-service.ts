/*!
 * DOM node classes and DomService, ported from the Python DOM module of browser-use
 * (the browser-use/browser-use repository on GitHub, browser_use/dom/).
 * Copyright (c) 2024 Gregor Zunic. Licensed under the MIT License; the full text is in NOTICE.
 * Modifications Copyright 2026 Muuklabs Inc, licensed under the Apache License 2.0.
 */
import type { Page } from '@playwright/test';

export interface Coordinates {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DOMElementData {
  tagName?: string;
  xpath?: string;
  attributes?: Record<string, string>;
  childrenTags?: string[];
  isInteractive?: boolean;
  isReference?: boolean;
  isTopElement?: boolean;
  isInViewport?: boolean;
  isVisible?: boolean;
  shadowRoot?: boolean;
  highlightIndex?: number | null;
  pageCoordinates?: Coordinates | null;
  viewportCoordinates?: Coordinates | null;
  children?: number[];
  type?: string;
  text?: string;
}

interface BuildDomTreeEvalResult {
  rootId: number;
  map: Record<string, DOMElementData>;
  truncated?: boolean;
  walkedNodes?: number;
  renderedBoxes?: number;
  walkMs?: number;
  renderMs?: number;
}

export interface DomTreeStats {
  // true when the in-page walk hit its deadline and returned a partial tree
  truncated: boolean;
  walkedNodes: number;
  renderedBoxes: number;
  walkMs: number;
  renderMs: number;
}

export interface DomTreeResult {
  elementTree: DOMElementNode | undefined;
  selectorMap: Record<number, DOMElementNode>;
  stats: DomTreeStats;
}

// Text gathered from a subtree is capped: an element's text only has to identify it, and an
// uncapped walk over a large container made processing O(elements x subtree) — synchronous work
// that blocks the test worker, where Playwright's own timeouts cannot fire.
export const MAX_TEXT_CHARS = 1000;
export const MAX_TEXT_NODES_VISITED = 2000;

export class DOMBaseNode {
  is_visible: boolean;
  parent: DOMElementNode | null;

  constructor(isVisible: boolean, parent: DOMElementNode | null = null) {
    this.is_visible = isVisible;
    this.parent = parent;
  }
}

export class DOMTextNode extends DOMBaseNode {
  text: string;
  type: string;

  constructor(text: string, isVisible: boolean, parent: DOMElementNode | null = null) {
    super(isVisible, parent);
    this.text = text;
    this.type = 'TEXT_NODE';
  }

  has_parent_with_highlight_index(): boolean {
    let current: DOMElementNode | null = this.parent;
    while (current !== null) {
      if (current.highlight_index !== null && current.highlight_index !== undefined) {
        return true;
      }
      current = current.parent;
    }
    return false;
  }
}

/**
 * Port of enhanced_css_selector_for_element from Python
 */
function convertSimpleXpathToCssSelector(xpath: string): string {
  if (!xpath) return '';

  xpath = xpath.replace(/^\/+/, '');
  const parts = xpath.split('/');
  const cssParts: string[] = [];

  for (let part of parts) {
    if (!part) continue;

    if (part.includes(':') && !part.includes('[')) {
      const basePart = part.replace(/:/g, '\\:');
      cssParts.push(basePart);
      continue;
    }

    if (part.includes('[')) {
      let basePart = part.substring(0, part.indexOf('['));

      if (basePart.includes(':')) {
        basePart = basePart.replace(/:/g, '\\:');
      }

      const indexPart = part.substring(part.indexOf('['));
      const indices = indexPart.split(']').filter(i => i).map(i => i.replace('[', ''));

      for (const idx of indices) {
        try {
          if (/^\d+$/.test(idx)) {
            const index = parseInt(idx) - 1;
            basePart += `:nth-of-type(${index + 1})`;
          } else if (idx === 'last()') {
            basePart += ':last-of-type';
          } else if (idx.includes('position()') && idx.includes('>1')) {
            basePart += ':nth-of-type(n+2)';
          }
        } catch (e) {
          continue;
        }
      }

      cssParts.push(basePart);
    } else {
      cssParts.push(part);
    }
  }

  return cssParts.join(' > ');
}

function enhancedCssSelectorForElement(element: DOMElementNode, includeDynamicAttributes = true): string {
  try {
    let cssSelector = convertSimpleXpathToCssSelector(element.xpath);

    if (element.attributes.class && includeDynamicAttributes) {
      const validClassNamePattern = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
      const classes = element.attributes.class.split(/\s+/);

      for (const className of classes) {
        if (!className.trim()) continue;
        if (validClassNamePattern.test(className)) {
          cssSelector += `.${className}`;
        }
      }
    }

    const SAFE_ATTRIBUTES = new Set([
      'id', 'name', 'type', 'placeholder',
      'aria-label', 'aria-labelledby', 'aria-describedby', 'role',
      'for', 'autocomplete', 'required', 'readonly',
      'alt', 'title', 'src', 'href', 'target'
    ]);

    if (includeDynamicAttributes) {
      SAFE_ATTRIBUTES.add('data-id');
      SAFE_ATTRIBUTES.add('data-qa');
      SAFE_ATTRIBUTES.add('data-cy');
      SAFE_ATTRIBUTES.add('data-testid');
    }

    for (const [attribute, value] of Object.entries(element.attributes)) {
      if (attribute === 'class') continue;
      if (!attribute.trim()) continue;
      if (!SAFE_ATTRIBUTES.has(attribute)) continue;

      const safeAttribute = attribute.replace(/:/g, '\\:');

      if (value === '') {
        cssSelector += `[${safeAttribute}]`;
      } else if (/["'<>`\n\r\t]/.test(value)) {
        let processedValue = value;
        if (processedValue.includes('\n')) {
          processedValue = processedValue.split('\n')[0];
        }
        const collapsedValue = processedValue.replace(/\s+/g, ' ').trim();
        const safeValue = collapsedValue.replace(/"/g, '\\"');
        cssSelector += `[${safeAttribute}*="${safeValue}"]`;
      } else {
        cssSelector += `[${safeAttribute}="${value}"]`;
      }
    }

    return cssSelector;

  } catch (error) {
    const tagName = element.tag_name || '*';
    return `${tagName}[highlight_index='${element.highlight_index}']`;
  }
}

export class DOMElementNode extends DOMBaseNode {
  tag_name: string;
  xpath: string;
  attributes: Record<string, string>;
  children: (DOMElementNode | DOMTextNode)[];
  childrenTags: string[];
  is_interactive: boolean;
  is_reference: boolean;
  is_top_element: boolean;
  is_in_viewport: boolean;
  shadow_root: boolean;
  highlight_index: number | null | undefined;
  page_coordinates: Coordinates | null;
  viewport_coordinates: Coordinates | null;
  private _css_selector: string | null;

  constructor(data: DOMElementData) {
    super(data.isVisible || false, null);

    this.tag_name = data.tagName || '';
    this.xpath = data.xpath || '';
    this.attributes = data.attributes || {};
    this.children = [];
    this.childrenTags = data.childrenTags || [];
    this.is_interactive = data.isInteractive || false;
    this.is_reference = data.isReference || false;
    this.is_top_element = data.isTopElement || false;
    this.is_in_viewport = data.isInViewport || false;
    this.shadow_root = data.shadowRoot || false;
    this.highlight_index = data.highlightIndex;
    this.page_coordinates = data.pageCoordinates || null;
    this.viewport_coordinates = data.viewportCoordinates || null;
    this._css_selector = null;
  }

  get css_selector(): string {
    if (this._css_selector === null) {
      this._css_selector = enhancedCssSelectorForElement(this, true);
    }
    return this._css_selector;
  }

  get_meaningful_text(): string {
    const semanticAttrs = ['value', 'aria-label', 'title', 'placeholder', 'alt', 'name'];
    for (const attr of semanticAttrs) {
      if (this.attributes[attr]) {
        return this.clean_text(this.attributes[attr]);
      }
    }

    const tag = this.tag_name.toLowerCase();

    if (tag === 'a') {
      for (const child of this.children) {
        if (!(child instanceof DOMElementNode)) continue;
        const ctag = child.tag_name.toLowerCase();

        if (ctag === 'img') {
          const alt = child.attributes.alt || '';
          const title = child.attributes.title || '';
          if (alt) return this.clean_text(alt);
          if (title) return this.clean_text(title);
        } else if (ctag === 'svg') {
          const ariaLabel = child.attributes['aria-label'] || '';
          const title = child.attributes.title || '';
          if (ariaLabel) return this.clean_text(ariaLabel);
          if (title) return this.clean_text(title);

          for (const g of child.children) {
            if (g instanceof DOMElementNode && g.tag_name.toLowerCase() === 'title') {
              const titleText = this.get_all_text_from_node(g);
              if (titleText) return this.clean_text(titleText);
            }
          }
        }
      }
    }

    if (tag === 'img') {
      const alt = this.attributes.alt || '';
      const title = this.attributes.title || '';
      if (alt) return this.clean_text(alt);
      if (title) return this.clean_text(title);
    }

    if (tag === 'svg') {
      const ariaLabel = this.attributes['aria-label'] || '';
      const title = this.attributes.title || '';
      if (ariaLabel) return this.clean_text(ariaLabel);
      if (title) return this.clean_text(title);

      for (const child of this.children) {
        if (child instanceof DOMElementNode && child.tag_name.toLowerCase() === 'title') {
          const titleText = this.get_all_text_from_node(child);
          if (titleText) return this.clean_text(titleText);
        }
      }
    }

    const textVal = this.get_all_children_text(-1).trim();
    return textVal ? this.clean_text(textVal) : '';
  }

  get_all_children_text(maxDepth = 1): string {
    const textParts: string[] = [];
    let chars = 0;
    let visited = 0;

    const collectText = (node: DOMElementNode | DOMTextNode, currentDepth: number): void => {
      if (maxDepth !== -1 && currentDepth > maxDepth) return;
      if (chars >= MAX_TEXT_CHARS || ++visited > MAX_TEXT_NODES_VISITED) return;

      if (node instanceof DOMTextNode) {
        if (node.text && node.is_visible) {
          const text = node.text.trim();
          textParts.push(text);
          chars += text.length + 1;
        }
      } else if (node instanceof DOMElementNode) {
        for (const child of node.children) {
          if (chars >= MAX_TEXT_CHARS || visited > MAX_TEXT_NODES_VISITED) return;
          collectText(child, currentDepth + 1);
        }
      }
    };

    const children = this.children || [];

    if (children.length === 1 && children[0] instanceof DOMElementNode) {
      const child = children[0];
      const tag = child.tag_name.toLowerCase();
      if (tag === 'div' || tag === 'span') {
        for (const gc of child.children) {
          collectText(gc, 1);
        }
        return textParts.filter(t => t).join(' ').slice(0, MAX_TEXT_CHARS);
      }
    }

    for (const child of children) {
      collectText(child, 1);
    }

    return textParts.filter(t => t).join(' ').slice(0, MAX_TEXT_CHARS);
  }

  get_all_text_from_node(node: DOMElementNode | DOMTextNode): string {
    if (node instanceof DOMTextNode) {
      return node.text;
    } else if (node instanceof DOMElementNode) {
      return node.get_all_children_text(-1);
    }
    return '';
  }

  clean_text(text: string): string {
    if (!text) return '';

    const parts = text.split(/\s+/);
    const mid = Math.floor(parts.length / 2);

    if (parts.length > 1) {
      const firstHalf = parts.slice(0, mid).join(' ');
      const secondHalf = parts.slice(mid).join(' ');
      if (firstHalf === secondHalf) {
        return firstHalf;
      }
    }

    return parts.join(' ');
  }
}

/**
 * Port of DomService from Python service.py
 */
export class DomService {
  async buildDomTree(
    page: Page,
    jsCode: string,
    options: {
      highlightElements?: boolean;
      focusElement?: number;
      viewportExpansion?: number;
      debugMode?: boolean;
      deadlineMs?: number;
    } = {}
  ): Promise<DomTreeResult> {
    const args = {
      doHighlightElements: options.highlightElements ?? true,
      focusHighlightIndex: options.focusElement ?? -1,
      viewportExpansion: options.viewportExpansion ?? -1,
      debugMode: options.debugMode ?? false,
      deadlineMs: options.deadlineMs ?? 0,
    };

    // Execute JS in browser
    const evalPage = await page.evaluate(({ code, params }: { code: string; params: typeof args }) => {
      eval(code);
      return (window as any).buildDomTreeMain(params);
    }, { code: jsCode, params: args }) as BuildDomTreeEvalResult;

    return this.constructDomTree(evalPage);
  }

  private constructDomTree(evalPage: BuildDomTreeEvalResult): DomTreeResult {
    const jsNodeMap = evalPage.map;
    const jsRootId = evalPage.rootId;

    const selectorMap: Record<number, DOMElementNode> = {};
    const nodeMap = new Map<string, DOMElementNode | DOMTextNode>();
    const childrenMap = new Map<string, number[]>();

    for (const [id, nodeData] of Object.entries(jsNodeMap)) {
      const { node, childrenIds } = this.parseNode(nodeData);
      if (!node) continue;

      nodeMap.set(id, node);
      childrenMap.set(id, childrenIds);

      if (node instanceof DOMElementNode && node.highlight_index !== null && node.highlight_index !== undefined) {
        selectorMap[node.highlight_index] = node;
      }
    }

    for (const [idStr, node] of nodeMap.entries()) {
      if (node instanceof DOMElementNode) {
        const childIds = childrenMap.get(idStr) || [];
        for (const childId of childIds) {
          const childNode = nodeMap.get(String(childId));
          if (childNode) {
            childNode.parent = node;
            node.children.push(childNode);
          }
        }
      }
    }

    const rootNode = nodeMap.get(String(jsRootId)) as DOMElementNode | undefined;

    const stats: DomTreeStats = {
      truncated: evalPage.truncated ?? false,
      walkedNodes: evalPage.walkedNodes ?? 0,
      renderedBoxes: evalPage.renderedBoxes ?? 0,
      walkMs: evalPage.walkMs ?? 0,
      renderMs: evalPage.renderMs ?? 0,
    };

    return { elementTree: rootNode, selectorMap, stats };
  }

  private parseNode(nodeData: DOMElementData): { node: DOMElementNode | DOMTextNode | null; childrenIds: number[] } {
    if (!nodeData) return { node: null, childrenIds: [] };

    if (nodeData.type === 'TEXT_NODE') {
      const textNode = new DOMTextNode(
        nodeData.text || '',
        nodeData.isVisible || false,
        null
      );
      return { node: textNode, childrenIds: [] };
    }

    const elementNode = new DOMElementNode(nodeData);
    const childrenIds = nodeData.children || [];

    return { node: elementNode, childrenIds };
  }
}
