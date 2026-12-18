"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  captureFailure: () => captureFailure,
  resolveOutputDir: () => resolveOutputDir,
  setupPageListeners: () => setupPageListeners,
  withCapture: () => withCapture
});
module.exports = __toCommonJS(index_exports);

// src/capture.ts
var import_fs3 = __toESM(require("fs"), 1);
var import_path3 = __toESM(require("path"), 1);

// src/helpers/dom-extractor.ts
var import_fs = require("fs");
var import_path = require("path");

// src/helpers/dom-service.ts
var MAX_TEXT_CHARS = 1e3;
var MAX_TEXT_NODES_VISITED = 2e3;
var DOMBaseNode = class {
  is_visible;
  parent;
  constructor(isVisible, parent = null) {
    this.is_visible = isVisible;
    this.parent = parent;
  }
};
var DOMTextNode = class extends DOMBaseNode {
  text;
  type;
  constructor(text, isVisible, parent = null) {
    super(isVisible, parent);
    this.text = text;
    this.type = "TEXT_NODE";
  }
  has_parent_with_highlight_index() {
    let current = this.parent;
    while (current !== null) {
      if (current.highlight_index !== null && current.highlight_index !== void 0) {
        return true;
      }
      current = current.parent;
    }
    return false;
  }
};
function convertSimpleXpathToCssSelector(xpath) {
  if (!xpath) return "";
  xpath = xpath.replace(/^\/+/, "");
  const parts = xpath.split("/");
  const cssParts = [];
  for (let part of parts) {
    if (!part) continue;
    if (part.includes(":") && !part.includes("[")) {
      const basePart = part.replace(/:/g, "\\:");
      cssParts.push(basePart);
      continue;
    }
    if (part.includes("[")) {
      let basePart = part.substring(0, part.indexOf("["));
      if (basePart.includes(":")) {
        basePart = basePart.replace(/:/g, "\\:");
      }
      const indexPart = part.substring(part.indexOf("["));
      const indices = indexPart.split("]").filter((i) => i).map((i) => i.replace("[", ""));
      for (const idx of indices) {
        try {
          if (/^\d+$/.test(idx)) {
            const index = parseInt(idx) - 1;
            basePart += `:nth-of-type(${index + 1})`;
          } else if (idx === "last()") {
            basePart += ":last-of-type";
          } else if (idx.includes("position()") && idx.includes(">1")) {
            basePart += ":nth-of-type(n+2)";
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
  return cssParts.join(" > ");
}
function enhancedCssSelectorForElement(element, includeDynamicAttributes = true) {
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
    const SAFE_ATTRIBUTES = /* @__PURE__ */ new Set([
      "id",
      "name",
      "type",
      "placeholder",
      "aria-label",
      "aria-labelledby",
      "aria-describedby",
      "role",
      "for",
      "autocomplete",
      "required",
      "readonly",
      "alt",
      "title",
      "src",
      "href",
      "target"
    ]);
    if (includeDynamicAttributes) {
      SAFE_ATTRIBUTES.add("data-id");
      SAFE_ATTRIBUTES.add("data-qa");
      SAFE_ATTRIBUTES.add("data-cy");
      SAFE_ATTRIBUTES.add("data-testid");
    }
    for (const [attribute, value] of Object.entries(element.attributes)) {
      if (attribute === "class") continue;
      if (!attribute.trim()) continue;
      if (!SAFE_ATTRIBUTES.has(attribute)) continue;
      const safeAttribute = attribute.replace(/:/g, "\\:");
      if (value === "") {
        cssSelector += `[${safeAttribute}]`;
      } else if (/["'<>`\n\r\t]/.test(value)) {
        let processedValue = value;
        if (processedValue.includes("\n")) {
          processedValue = processedValue.split("\n")[0];
        }
        const collapsedValue = processedValue.replace(/\s+/g, " ").trim();
        const safeValue = collapsedValue.replace(/"/g, '\\"');
        cssSelector += `[${safeAttribute}*="${safeValue}"]`;
      } else {
        cssSelector += `[${safeAttribute}="${value}"]`;
      }
    }
    return cssSelector;
  } catch (error) {
    const tagName = element.tag_name || "*";
    return `${tagName}[highlight_index='${element.highlight_index}']`;
  }
}
var DOMElementNode = class _DOMElementNode extends DOMBaseNode {
  tag_name;
  xpath;
  attributes;
  children;
  childrenTags;
  is_interactive;
  is_reference;
  is_top_element;
  is_in_viewport;
  shadow_root;
  highlight_index;
  page_coordinates;
  viewport_coordinates;
  _css_selector;
  constructor(data) {
    super(data.isVisible || false, null);
    this.tag_name = data.tagName || "";
    this.xpath = data.xpath || "";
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
  get css_selector() {
    if (this._css_selector === null) {
      this._css_selector = enhancedCssSelectorForElement(this, true);
    }
    return this._css_selector;
  }
  get_meaningful_text() {
    const semanticAttrs = ["value", "aria-label", "title", "placeholder", "alt", "name"];
    for (const attr of semanticAttrs) {
      if (this.attributes[attr]) {
        return this.clean_text(this.attributes[attr]);
      }
    }
    const tag = this.tag_name.toLowerCase();
    if (tag === "a") {
      for (const child of this.children) {
        if (!(child instanceof _DOMElementNode)) continue;
        const ctag = child.tag_name.toLowerCase();
        if (ctag === "img") {
          const alt = child.attributes.alt || "";
          const title = child.attributes.title || "";
          if (alt) return this.clean_text(alt);
          if (title) return this.clean_text(title);
        } else if (ctag === "svg") {
          const ariaLabel = child.attributes["aria-label"] || "";
          const title = child.attributes.title || "";
          if (ariaLabel) return this.clean_text(ariaLabel);
          if (title) return this.clean_text(title);
          for (const g of child.children) {
            if (g instanceof _DOMElementNode && g.tag_name.toLowerCase() === "title") {
              const titleText = this.get_all_text_from_node(g);
              if (titleText) return this.clean_text(titleText);
            }
          }
        }
      }
    }
    if (tag === "img") {
      const alt = this.attributes.alt || "";
      const title = this.attributes.title || "";
      if (alt) return this.clean_text(alt);
      if (title) return this.clean_text(title);
    }
    if (tag === "svg") {
      const ariaLabel = this.attributes["aria-label"] || "";
      const title = this.attributes.title || "";
      if (ariaLabel) return this.clean_text(ariaLabel);
      if (title) return this.clean_text(title);
      for (const child of this.children) {
        if (child instanceof _DOMElementNode && child.tag_name.toLowerCase() === "title") {
          const titleText = this.get_all_text_from_node(child);
          if (titleText) return this.clean_text(titleText);
        }
      }
    }
    const textVal = this.get_all_children_text(-1).trim();
    return textVal ? this.clean_text(textVal) : "";
  }
  get_all_children_text(maxDepth = 1) {
    const textParts = [];
    let chars = 0;
    let visited = 0;
    const collectText = (node, currentDepth) => {
      if (maxDepth !== -1 && currentDepth > maxDepth) return;
      if (chars >= MAX_TEXT_CHARS || ++visited > MAX_TEXT_NODES_VISITED) return;
      if (node instanceof DOMTextNode) {
        if (node.text && node.is_visible) {
          const text = node.text.trim();
          textParts.push(text);
          chars += text.length + 1;
        }
      } else if (node instanceof _DOMElementNode) {
        for (const child of node.children) {
          if (chars >= MAX_TEXT_CHARS || visited > MAX_TEXT_NODES_VISITED) return;
          collectText(child, currentDepth + 1);
        }
      }
    };
    const children = this.children || [];
    if (children.length === 1 && children[0] instanceof _DOMElementNode) {
      const child = children[0];
      const tag = child.tag_name.toLowerCase();
      if (tag === "div" || tag === "span") {
        for (const gc of child.children) {
          collectText(gc, 1);
        }
        return textParts.filter((t) => t).join(" ").slice(0, MAX_TEXT_CHARS);
      }
    }
    for (const child of children) {
      collectText(child, 1);
    }
    return textParts.filter((t) => t).join(" ").slice(0, MAX_TEXT_CHARS);
  }
  get_all_text_from_node(node) {
    if (node instanceof DOMTextNode) {
      return node.text;
    } else if (node instanceof _DOMElementNode) {
      return node.get_all_children_text(-1);
    }
    return "";
  }
  clean_text(text) {
    if (!text) return "";
    const parts = text.split(/\s+/);
    const mid = Math.floor(parts.length / 2);
    if (parts.length > 1) {
      const firstHalf = parts.slice(0, mid).join(" ");
      const secondHalf = parts.slice(mid).join(" ");
      if (firstHalf === secondHalf) {
        return firstHalf;
      }
    }
    return parts.join(" ");
  }
};
var DomService = class {
  async buildDomTree(page, jsCode, options = {}) {
    const args = {
      doHighlightElements: options.highlightElements ?? true,
      focusHighlightIndex: options.focusElement ?? -1,
      viewportExpansion: options.viewportExpansion ?? -1,
      debugMode: options.debugMode ?? false,
      deadlineMs: options.deadlineMs ?? 0
    };
    const evalPage = await page.evaluate(({ code, params }) => {
      eval(code);
      return window.buildDomTreeMain(params);
    }, { code: jsCode, params: args });
    return this.constructDomTree(evalPage);
  }
  constructDomTree(evalPage2) {
    const jsNodeMap = evalPage2.map;
    const jsRootId = evalPage2.rootId;
    const selectorMap = {};
    const nodeMap = /* @__PURE__ */ new Map();
    const childrenMap = /* @__PURE__ */ new Map();
    for (const [id, nodeData] of Object.entries(jsNodeMap)) {
      const { node, childrenIds } = this.parseNode(nodeData);
      if (!node) continue;
      nodeMap.set(id, node);
      childrenMap.set(id, childrenIds);
      if (node instanceof DOMElementNode && node.highlight_index !== null && node.highlight_index !== void 0) {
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
    const rootNode = nodeMap.get(String(jsRootId));
    const stats = {
      truncated: evalPage2.truncated ?? false,
      walkedNodes: evalPage2.walkedNodes ?? 0,
      renderedBoxes: evalPage2.renderedBoxes ?? 0,
      walkMs: evalPage2.walkMs ?? 0,
      renderMs: evalPage2.renderMs ?? 0
    };
    return { elementTree: rootNode, selectorMap, stats };
  }
  parseNode(nodeData) {
    if (!nodeData) return { node: null, childrenIds: [] };
    if (nodeData.type === "TEXT_NODE") {
      const textNode = new DOMTextNode(
        nodeData.text || "",
        nodeData.isVisible || false,
        null
      );
      return { node: textNode, childrenIds: [] };
    }
    const elementNode = new DOMElementNode(nodeData);
    const childrenIds = nodeData.children || [];
    return { node: elementNode, childrenIds };
  }
};

// src/helpers/dom-extractor.ts
var _currentDir = __dirname;
var MAX_ELEMENTS = 250;
var CaptureStoppedError = class extends Error {
  constructor() {
    super("capture stopped: budget exhausted");
    this.name = "CaptureStoppedError";
  }
};
var YIELD_EVERY = 50;
var yieldToEventLoop = () => new Promise((resolve) => setImmediate(resolve));
function withTimeout(work, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}
async function extractAndSaveElements(page2, outputDir, options2 = {}) {
  const checkStop = () => {
    if (options2.shouldStop?.()) throw new CaptureStoppedError();
  };
  try {
    if (!(0, import_fs.existsSync)(outputDir)) (0, import_fs.mkdirSync)(outputDir, { recursive: true });
    const jsCode2 = (0, import_fs.readFileSync)((0, import_path.join)(_currentDir, "buildDomTree.js"), "utf8");
    const domService = new DomService();
    const { selectorMap, stats } = await domService.buildDomTree(page2, jsCode2, {
      highlightElements: true,
      focusElement: -1,
      viewportExpansion: -1,
      debugMode: false,
      deadlineMs: options2.walkDeadlineMs ?? 0
    });
    checkStop();
    const elements = Object.fromEntries(
      Object.entries(selectorMap).sort(([a], [b]) => parseInt(a) - parseInt(b))
    );
    const { processed: processedElements, omitted } = await processFilteredElements(filterElements(elements), MAX_ELEMENTS, checkStop);
    checkStop();
    const screenshotPath = (0, import_path.join)(outputDir, "failure_screenshot.png");
    await page2.screenshot({ path: screenshotPath, fullPage: false });
    const jsonPath = (0, import_path.join)(outputDir, "dom_elements.json");
    (0, import_fs.writeFileSync)(jsonPath, JSON.stringify({
      metadata: {
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        url: page2.url(),
        total_elements: processedElements.length,
        interactive_elements: processedElements.filter((e) => e.is_interactive).length,
        reference_elements: processedElements.filter((e) => e.is_reference).length,
        screenshot: "failure_screenshot.png",
        // true when elements are missing from this list: the page walk ran out of time
        // (walk_truncated), or the page had more than element_limit elements (elements_omitted)
        truncated: stats.truncated || omitted > 0,
        walk_truncated: stats.truncated,
        elements_omitted: omitted,
        element_limit: MAX_ELEMENTS
      },
      elements: processedElements
    }, null, 2));
    await withTimeout(
      page2.evaluate(() => window.amikooCleanupHighlights?.()),
      1e3
    ).catch(() => {
    });
    checkStop();
    const plainScreenshotPath = (0, import_path.join)(outputDir, "failure_screenshot_plain.png");
    await page2.screenshot({ path: plainScreenshotPath, fullPage: false }).catch(() => {
    });
    return { jsonPath, screenshotPath, plainScreenshotPath, outputDir, stats: { ...stats, elements: processedElements.length, elementsOmitted: omitted } };
  } catch (error) {
    if (!(error instanceof CaptureStoppedError) && !options2.shouldStop?.()) console.error("[amikoo-capture] DOM extractor error:", error);
    throw error;
  }
}
function filterElements(elements) {
  const filtered = {};
  for (const [idx, elem] of Object.entries(elements)) {
    const isInteractive = elem.is_interactive;
    const isReference = elem.is_reference;
    if (isInteractive || isReference) {
      filtered[idx] = elem;
    }
  }
  return filtered;
}
async function processFilteredElements(elements, maxElements = MAX_ELEMENTS, checkStop = () => {
}) {
  const selected = [];
  let omitted = 0;
  for (const [index, el] of Object.entries(elements)) {
    const tag = (el.tag_name || "").toLowerCase();
    if (tag === "script" || tag === "style") continue;
    if (selected.length < maxElements) selected.push([index, el]);
    else omitted++;
  }
  const allProcessed = [];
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
      const elementType = isInteractive ? "interactive" : "reference";
      const childrenTags = el.childrenTags && el.childrenTags.length > 0 ? el.childrenTags : el.children.filter((child) => child.tag_name).map((child) => child.tag_name.toLowerCase());
      const elementData = {
        tag,
        attributes,
        content: fullText,
        children_tags: childrenTags,
        coords,
        selector,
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
function getTextNearNode(index, selectorMap, maxLookback = 1) {
  const node = selectorMap[index];
  if (!node || !node.parent) return "";
  const tag = node.tag_name.toLowerCase();
  const attrs = node.attributes || {};
  if (tag === "input") {
    for (const attr of ["placeholder", "value", "aria-label", "title", "alt", "name"]) {
      if (attrs[attr]) {
        return cleanText(attrs[attr]);
      }
    }
    return "";
  }
  const textVal = node.get_meaningful_text().trim();
  if (textVal) {
    return cleanText(textVal);
  }
  for (const child of node.children) {
    if (!(child instanceof DOMElementNode)) continue;
    const ctag = child.tag_name.toLowerCase();
    const cattrs = child.attributes || {};
    if (ctag === "input") {
      for (const attr of ["placeholder", "value", "aria-label", "title", "alt", "name"]) {
        if (cattrs[attr]) {
          return cleanText(cattrs[attr]);
        }
      }
      continue;
    }
    const ctext = child.get_all_children_text ? child.get_all_children_text(-1) : "";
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
        if (stag === "input") {
          for (const attr of ["placeholder", "value", "aria-label", "title", "alt", "name"]) {
            if (sattrs[attr]) {
              return cleanText(sattrs[attr]);
            }
          }
          continue;
        }
        const stext = sib.get_all_children_text ? sib.get_all_children_text(-1) : "";
        if (stext) {
          return cleanText(stext);
        }
      }
    }
  }
  const deepText = findDeepInputText(node);
  if (deepText) return deepText;
  return "";
}
function findDeepInputText(node, budget = { visited: 0 }) {
  if (++budget.visited > MAX_TEXT_NODES_VISITED) return "";
  if (node instanceof DOMElementNode && node.tag_name && node.tag_name.toLowerCase() === "input") {
    const attrs = node.attributes || {};
    for (const attr of ["placeholder", "value", "aria-label", "title", "alt", "name"]) {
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
  return "";
}
function cleanText(text) {
  if (!text) return "";
  const parts = text.split(/\s+/);
  const mid = Math.floor(parts.length / 2);
  if (parts.length > 1) {
    const firstHalf = parts.slice(0, mid);
    const secondHalf = parts.slice(mid);
    if (firstHalf.length === secondHalf.length && firstHalf.every((val, i) => val === secondHalf[i])) {
      return firstHalf.join(" ");
    }
  }
  return parts.join(" ");
}

// src/helpers/failure-analyzer.ts
var import_fs2 = __toESM(require("fs"), 1);
var import_path2 = __toESM(require("path"), 1);
function setupPageListeners(page2) {
  const consoleLogs = [];
  const networkFailures = [];
  const MAX_CONSOLE_ENTRIES = 500;
  page2.on("console", (msg) => {
    if (consoleLogs.length >= MAX_CONSOLE_ENTRIES) return;
    const loc = msg.location();
    consoleLogs.push({
      type: msg.type(),
      text: msg.text(),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      location: {
        url: loc.url,
        lineNumber: loc.lineNumber,
        columnNumber: loc.columnNumber
      }
    });
  });
  page2.on("pageerror", (err) => {
    if (consoleLogs.length >= MAX_CONSOLE_ENTRIES) return;
    consoleLogs.push({
      type: "pageerror",
      text: err.message,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  page2.on("response", (response) => {
    if (response.status() >= 400) {
      networkFailures.push({
        url: response.url(),
        method: response.request().method(),
        status: response.status(),
        statusText: response.statusText(),
        resourceType: response.request().resourceType(),
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
  });
  page2.on("requestfailed", (request) => {
    networkFailures.push({
      url: request.url(),
      method: request.method(),
      status: 0,
      statusText: request.failure()?.errorText ?? "Request failed",
      resourceType: request.resourceType(),
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  return { consoleLogs, networkFailures };
}
var PAGE_TITLE_TIMEOUT_MS = 1500;
async function analyzeFailure(page2, testInfo, consoleLogs, networkFailures, artifacts, capture) {
  const error = testInfo.error ?? testInfo.errors?.[0] ?? {};
  const errorMessage = stripAnsi(error.message ?? "");
  const errorStack = stripAnsi(error.stack ?? "");
  const now = /* @__PURE__ */ new Date();
  const duration = testInfo.duration ?? 0;
  const testStart = new Date(now.getTime() - duration).toISOString();
  const failureCapture = now.toISOString();
  const allErrors = testInfo.errors ?? [];
  const allMessages = allErrors.map((e) => stripAnsi(e.message ?? "")).filter(Boolean);
  const allStacks = allErrors.map((e) => stripAnsi(e.stack ?? "")).filter(Boolean);
  const combinedText = [errorMessage, errorStack, ...allMessages, ...allStacks].join("\n");
  const selector = extractSelector(combinedText);
  const action = extractAction(combinedText);
  const errorFirstLine = errorMessage.split("\n")[0];
  const location = extractLocation(errorStack, testInfo, allStacks);
  const context = allMessages.length > 1 ? allMessages.join("\n\n") : errorMessage;
  let pageTitle = null;
  let titleTimer;
  try {
    pageTitle = await Promise.race([
      page2.title(),
      new Promise((resolve) => {
        titleTimer = setTimeout(() => resolve(null), PAGE_TITLE_TIMEOUT_MS);
      })
    ]);
  } catch {
  } finally {
    clearTimeout(titleTimer);
  }
  const isTimeout = /timeout/i.test(errorMessage);
  const timeoutMs = extractTimeoutMs(errorMessage);
  const snippet = generateSnippet(errorStack, testInfo, consoleLogs, allStacks);
  const causes = extractCauseChain(error);
  const rawErrors = testInfo.errors ?? [];
  const errors = rawErrors.map((err) => {
    const msg = stripAnsi(err.message ?? "");
    const stk = stripAnsi(err.stack ?? "");
    return {
      message: msg,
      stack: stk,
      pw_console: generateSnippet(stk, testInfo, consoleLogs),
      isTimeout: /timeout/i.test(msg),
      timeoutMs: extractTimeoutMs(msg),
      causes: extractCauseChain(err)
    };
  });
  const analysis = {
    // Backward-compatible
    selector,
    action,
    error: errorFirstLine,
    location,
    context,
    pw_console: snippet,
    // v3 enriched
    test: {
      testId: testInfo.testId,
      title: testInfo.title,
      titlePath: testInfo.titlePath,
      file: testInfo.file,
      line: testInfo.line ?? null,
      project: testInfo.project.name,
      retries: testInfo.project.retries,
      retry: testInfo.retry,
      duration,
      status: testInfo.status,
      expectedStatus: testInfo.expectedStatus,
      tags: testInfo.tags ?? []
    },
    page: {
      url: page2.url(),
      title: pageTitle,
      viewport: page2.viewportSize()
    },
    selectorDetails: extractSelectorDetails(combinedText),
    consoleLogs,
    consoleErrors: consoleLogs.filter(
      (e) => e.type === "error" || e.type === "pageerror"
    ),
    networkFailures,
    errorDetails: {
      message: errorMessage,
      stack: errorStack,
      isTimeout,
      timeoutMs,
      causes
    },
    errors,
    timing: {
      testStart,
      failureCapture,
      duration
    },
    _version: 3
  };
  if (capture) analysis.capture = capture;
  import_fs2.default.writeFileSync(artifacts.failureInfoPath, JSON.stringify(analysis, null, 2));
  return analysis;
}
function generateSnippet(stack, testInfo, consoleLogs, allStacks) {
  let lineNumber = null;
  let targetFile = testInfo.file;
  const escaped = testInfo.file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = stack.match(new RegExp(`${escaped}:(\\d+):(\\d+)`));
  if (match) {
    lineNumber = parseInt(match[1], 10);
  }
  if (lineNumber == null && allStacks) {
    for (const stk of allStacks) {
      const userFileMatch = stk.match(
        /(?:at\s+.+?\s+\()?([^\s(]+\.(?:ts|js|mjs)):(\d+):\d+\)?/
      );
      if (userFileMatch && !userFileMatch[1].includes("node_modules")) {
        targetFile = userFileMatch[1];
        lineNumber = parseInt(userFileMatch[2], 10);
        break;
      }
    }
  }
  if (lineNumber == null) {
    const line = testInfo.line;
    if (line) lineNumber = line;
  }
  if (lineNumber == null && consoleLogs) {
    lineNumber = resolveLineFromConsoleSteps(consoleLogs, testInfo);
  }
  if (lineNumber == null) return null;
  return formatSnippet(targetFile, lineNumber);
}
function formatSnippet(filePath, lineNumber) {
  let lines;
  try {
    lines = import_fs2.default.readFileSync(filePath, "utf-8").split("\n");
  } catch {
    return null;
  }
  const start = Math.max(0, lineNumber - 5);
  const end = Math.min(lines.length, lineNumber + 3);
  const slice = lines.slice(start, end);
  const maxLineNum = end;
  const gutterWidth = String(maxLineNum).length;
  return slice.map((text, i) => {
    const num = start + i + 1;
    const marker = num === lineNumber ? ">" : " ";
    const padded = String(num).padStart(gutterWidth);
    return `${marker} ${padded} | ${text}`;
  }).join("\n");
}
function resolveLineFromConsoleSteps(consoleLogs, testInfo) {
  let lastStepNumber = null;
  for (let i = consoleLogs.length - 1; i >= 0; i--) {
    const stepMatch = consoleLogs[i].text.match(/^step:(\d+)$/);
    if (stepMatch) {
      lastStepNumber = parseInt(stepMatch[1], 10);
      break;
    }
  }
  if (lastStepNumber == null) return null;
  let lines;
  try {
    lines = import_fs2.default.readFileSync(testInfo.file, "utf-8").split("\n");
  } catch {
    return null;
  }
  let stepCount = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].match(/console\.log\(['"`]step:/)) {
      stepCount++;
      if (stepCount === lastStepNumber) {
        return i + 2;
      }
    }
  }
  return null;
}
function extractCauseChain(error) {
  const causes = [];
  const seen = /* @__PURE__ */ new WeakSet();
  let current = error;
  for (let depth = 0; depth < 10; depth++) {
    if (current == null || typeof current !== "object") break;
    const cause = current.cause;
    if (cause == null || typeof cause !== "object") break;
    if (seen.has(cause)) break;
    seen.add(cause);
    const causeErr = cause;
    causes.push({
      message: causeErr.message ?? String(cause),
      stack: causeErr.stack ?? ""
    });
    current = cause;
  }
  return causes;
}
function extractTimeoutMs(msg) {
  if (!/timeout/i.test(msg)) return null;
  const match = msg.match(/(\d+)\s*ms/);
  return match ? parseInt(match[1], 10) : null;
}
function stripAnsi(str) {
  return str.replace(/\u001b\[[0-9;]*m/g, "");
}
var SELECTOR_PATTERNS = [
  { method: "locator", regex: /locator\((['"])(.+?)\1\)/ },
  { method: "getByRole", regex: /getByRole\((['"])(.+?)\1\)/ },
  { method: "getByText", regex: /getByText\((['"])(.+?)\1\)/ },
  { method: "getByTestId", regex: /getByTestId\((['"])(.+?)\1\)/ },
  { method: "getByLabel", regex: /getByLabel\((['"])(.+?)\1\)/ },
  { method: "getByPlaceholder", regex: /getByPlaceholder\((['"])(.+?)\1\)/ },
  { method: "getByAltText", regex: /getByAltText\((['"])(.+?)\1\)/ },
  { method: "getByTitle", regex: /getByTitle\((['"])(.+?)\1\)/ },
  { method: "frameLocator", regex: /frameLocator\((['"])(.+?)\1\)/ }
];
var CALL_LOG_SELECTOR_PATTERN = /waiting for locator\((['"])(.+?)\1\)/;
var ESCAPED_LOCATOR_PATTERN = /locator\((['"])(.+?)(?:\\['"]|.)*?\1\)/;
function extractSelector(text) {
  for (const { regex } of SELECTOR_PATTERNS) {
    const match = text.match(regex);
    if (match) return match[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
  }
  const callLogMatch = text.match(CALL_LOG_SELECTOR_PATTERN);
  if (callLogMatch) return callLogMatch[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
  const escapedMatch = text.match(ESCAPED_LOCATOR_PATTERN);
  if (escapedMatch) return escapedMatch[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
  return "";
}
function extractAction(text) {
  const locatorActionMatch = text.match(/locator\.(\w+):/);
  if (locatorActionMatch) return locatorActionMatch[1];
  if (text.includes(".selectOption")) return "selectOption";
  if (text.includes(".pressSequentially")) return "pressSequentially";
  if (text.includes(".dblclick")) return "dblclick";
  if (text.includes(".click")) return "click";
  if (text.includes(".fill")) return "fill";
  if (text.includes(".type")) return "type";
  if (text.includes(".hover")) return "hover";
  if (text.includes(".check")) return "check";
  if (text.includes(".uncheck")) return "uncheck";
  if (text.includes(".select")) return "select";
  if (text.includes(".press")) return "press";
  if (text.includes(".scroll")) return "scroll";
  if (text.includes(".drag")) return "drag";
  if (text.includes(".waitFor")) return "waitFor";
  if (text.includes(".goto")) return "goto";
  if (text.includes(".navigate")) return "navigate";
  if (text.includes("toBeVisible")) return "toBeVisible";
  if (text.includes("toHaveText")) return "toHaveText";
  if (text.includes("toContainText")) return "toContainText";
  if (text.includes("toBeEnabled")) return "toBeEnabled";
  if (text.includes("toBeDisabled")) return "toBeDisabled";
  if (text.includes("toHaveClass")) return "toHaveClass";
  if (/timeout/i.test(text)) return "wait";
  return "";
}
function extractLocation(stack, testInfo, allStacks) {
  const escaped = testInfo.file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = stack.match(new RegExp(`${escaped}:(\\d+):(\\d+)`));
  if (match) {
    return `${import_path2.default.basename(testInfo.file)}:${match[1]}`;
  }
  const stacksToSearch = allStacks ? [stack, ...allStacks] : [stack];
  for (const stk of stacksToSearch) {
    const fileMatches = stk.matchAll(
      /(?:at\s+(?:.+?\s+)?\(?)?([^\s(]+\.(?:ts|js|mjs)):(\d+):\d+\)?/g
    );
    for (const fm of fileMatches) {
      if (!fm[1].includes("node_modules")) {
        return `${import_path2.default.basename(fm[1])}:${fm[2]}`;
      }
    }
  }
  const line = testInfo.line;
  if (line) {
    return `${import_path2.default.basename(testInfo.file)}:${line}`;
  }
  return "";
}
function extractSelectorDetails(text) {
  for (const { method, regex } of SELECTOR_PATTERNS) {
    const match = text.match(regex);
    if (match) {
      const value = match[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
      return { raw: match[0], method, value };
    }
  }
  return null;
}

// src/capture.ts
var DEFAULT_BUDGET_MS = 3e4;
var MIN_BUDGET_MS = 1e4;
var FALLBACK_RESERVE_MS = 5e3;
var WALK_SHARE = 0.6;
var CLEANUP_TIMEOUT_MS = 1e3;
function resolveBudgetMs(testTimeoutMs, budgetSetting = process.env.AMIKOO_CAPTURE_BUDGET_MS) {
  const fromEnv = Number(budgetSetting);
  let budget = Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_BUDGET_MS;
  if (testTimeoutMs > 0) budget = Math.min(budget, Math.floor(testTimeoutMs / 2));
  return Math.max(budget, MIN_BUDGET_MS);
}
var BudgetExceeded = class extends Error {
};
function withDeadline(work, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new BudgetExceeded()), Math.max(0, ms));
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}
var secs = (ms) => `${(ms / 1e3).toFixed(1)}s`;
var CAPTURED = Symbol.for("amikoo-capture.captured");
async function captureFailure(page2, testInfo, consoleLogs, networkFailures) {
  if (testInfo.status === testInfo.expectedStatus) return;
  if (testInfo[CAPTURED]) return;
  testInfo[CAPTURED] = true;
  console.log("\n[amikoo-capture] Capturing DOM state...");
  consoleLogs = consoleLogs.slice();
  const started = Date.now();
  const budgetMs = resolveBudgetMs(testInfo.timeout);
  const mainBudgetMs = Math.max(budgetMs - FALLBACK_RESERVE_MS, 1e3);
  const outputDir = resolveOutputDir(testInfo);
  let stage = "buildDomTree";
  let stopped = false;
  let stats;
  const work = (async () => {
    const extraction = await extractAndSaveElements(page2, outputDir, {
      walkDeadlineMs: Math.floor(mainBudgetMs * WALK_SHARE),
      shouldStop: () => stopped
    });
    stats = extraction.stats;
    if (stopped) throw new CaptureStoppedError();
    stage = "analyzeFailure";
    const failureInfoPath = import_path3.default.join(extraction.outputDir, "failure_info.json");
    const capture = {
      status: stats.truncated || stats.elementsOmitted > 0 ? "truncated" : "complete",
      durationMs: Date.now() - started,
      budgetMs,
      walkedNodes: stats.walkedNodes,
      elements: stats.elements,
      ...stats.truncated ? { walkTruncated: true } : {},
      ...stats.elementsOmitted > 0 ? { elementsOmitted: stats.elementsOmitted } : {}
    };
    await analyzeFailure(page2, testInfo, consoleLogs, networkFailures, {
      jsonPath: extraction.jsonPath,
      screenshotPath: extraction.screenshotPath,
      failureInfoPath
    }, capture);
    if (stopped) throw new CaptureStoppedError();
    stage = "attach";
    await attachArtifacts(testInfo, failureInfoPath, extraction);
  })();
  work.catch(() => {
  });
  try {
    await withDeadline(work, mainBudgetMs);
    const s = stats;
    console.log(
      `[amikoo-capture] DOM capture completed in ${secs(Date.now() - started)} (${s.walkedNodes} nodes walked in ${secs(s.walkMs)}, ${s.renderedBoxes} boxes drawn in ${secs(s.renderMs)}, ${s.elements} elements saved${s.truncated ? ", walk TRUNCATED at its budget" : ""}${s.elementsOmitted > 0 ? `, ${s.elementsOmitted} more left out past the element limit` : ""})`
    );
    return;
  } catch (error) {
    stopped = true;
    if (error instanceof BudgetExceeded) {
      console.warn(
        `[amikoo-capture] DOM capture stopped at its ${secs(mainBudgetMs)} budget during ${stage}; saving a plain screenshot instead`
      );
    } else {
      console.error(`[amikoo-capture] Error capturing DOM state during ${stage}:`, error);
    }
  }
  if (stage === "attach") return;
  await captureFallback(page2, testInfo, consoleLogs, networkFailures, outputDir, {
    status: "partial",
    stage,
    durationMs: Date.now() - started,
    budgetMs
  });
}
async function captureFallback(page2, testInfo, consoleLogs, networkFailures, outputDir, capture) {
  const fallbackStart = Date.now();
  const remaining = () => FALLBACK_RESERVE_MS - (Date.now() - fallbackStart);
  try {
    import_fs3.default.mkdirSync(outputDir, { recursive: true });
    const failureInfoPath = import_path3.default.join(outputDir, "failure_info.json");
    const screenshotPath = import_path3.default.join(outputDir, "failure_screenshot_plain.png");
    let haveInfo = false;
    try {
      await withDeadline(
        analyzeFailure(page2, testInfo, consoleLogs, networkFailures, {
          jsonPath: "",
          screenshotPath,
          failureInfoPath
        }, capture),
        2e3
      );
      haveInfo = true;
    } catch {
    }
    await withDeadline(
      page2.evaluate(() => window.amikooCleanupHighlights?.()),
      Math.min(CLEANUP_TIMEOUT_MS, Math.max(remaining() - 1e3, 0))
    ).catch(() => {
    });
    let haveScreenshot = false;
    const screenshotMs = remaining();
    if (screenshotMs > 250) {
      try {
        await withDeadline(page2.screenshot({ path: screenshotPath, fullPage: false, timeout: screenshotMs }), screenshotMs);
        haveScreenshot = true;
      } catch {
      }
    }
    if (haveInfo) await attach(testInfo, "capture-failure_info.json", failureInfoPath, "application/json");
    if (haveScreenshot) await attach(testInfo, "capture-failure_screenshot_plain.png", screenshotPath, "image/png");
    const saved = [haveInfo && "failure_info.json", haveScreenshot && "plain screenshot"].filter(Boolean).join(" + ") || "nothing";
    console.log(`[amikoo-capture] Saved fallback capture in ${secs(Date.now() - fallbackStart)}: ${saved}`);
  } catch (error) {
    console.error("[amikoo-capture] Fallback capture failed:", error);
  }
}
async function attach(testInfo, name, filePath, contentType) {
  try {
    await testInfo.attach(name, { path: filePath, contentType });
  } catch (error) {
    console.error(`[amikoo-capture] Failed to attach ${name}:`, error);
  }
}
async function attachArtifacts(testInfo, failureInfoPath, extraction) {
  await attach(testInfo, "capture-failure_info.json", failureInfoPath, "application/json");
  await attach(testInfo, "capture-dom_elements.json", extraction.jsonPath, "application/json");
  await attach(testInfo, "capture-failure_screenshot.png", extraction.screenshotPath, "image/png");
  if (import_fs3.default.existsSync(extraction.plainScreenshotPath)) {
    await attach(testInfo, "capture-failure_screenshot_plain.png", extraction.plainScreenshotPath, "image/png");
  }
}
function resolveOutputDir(testInfo, captureDir = process.env.AMIKOO_CAPTURE_DIR) {
  const root = captureDir || import_path3.default.join("test-results", "amikoo-capture");
  const slug = testInfo.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "test";
  const id = String(testInfo.testId || "");
  const retry = testInfo.retry ? `-retry${testInfo.retry}` : "";
  return import_path3.default.join(root, `${slug}${id ? "-" + id : ""}${retry}`);
}

// src/fixture.ts
var WRAPPED = Symbol.for("amikoo-capture.withCapture");
var CACHE_KEY = Symbol.for("amikoo-capture.cache");
var cache = globalThis[CACHE_KEY] ??= /* @__PURE__ */ new WeakMap();
var STATE = Symbol.for("amikoo-capture.state");
var stateOf = (testInfo) => testInfo[STATE] ??= { consoleLogs: [], networkFailures: [] };
function withCapture(base) {
  if (!base || base[WRAPPED]) return base;
  const hit = cache.get(base);
  if (hit) return hit;
  const wrapped = base.extend({
    _amikooCapture: [
      async ({ playwright }, use, testInfo) => {
        onTestFunctionEnd(testInfo, () => captureCurrentPage(playwright, testInfo));
        await use();
      },
      { auto: true }
    ],
    page: async ({ page: page2 }, use, testInfo) => {
      const state = stateOf(testInfo);
      const listeners = setupPageListeners(page2);
      Object.assign(state, { page: page2 }, listeners);
      await use(page2);
      await captureFailure(page2, testInfo, listeners.consoleLogs, listeners.networkFailures);
    }
  });
  Object.defineProperty(wrapped, WRAPPED, { value: true });
  cache.set(base, wrapped);
  return wrapped;
}
async function captureCurrentPage(playwright, testInfo) {
  if (testInfo.status === testInfo.expectedStatus) return;
  try {
    const state = stateOf(testInfo);
    const own = state.page && !state.page.isClosed() ? state.page : void 0;
    const page2 = own ?? newestOpenPage(playwright);
    if (!page2) return;
    await captureFailure(page2, testInfo, own ? state.consoleLogs : [], own ? state.networkFailures : []);
  } catch (error) {
    console.error("[amikoo-capture] Capture at the end of the test failed:", error);
  }
}
function newestOpenPage(playwright) {
  try {
    const contexts = typeof playwright?._allContexts === "function" ? [...playwright._allContexts()] : [playwright?.chromium, playwright?.firefox, playwright?.webkit].flatMap((t) => t?._contexts ? [...t._contexts] : []);
    const pages = contexts.flatMap((c) => typeof c?.pages === "function" ? c.pages() : []);
    return pages.filter((p) => !p.isClosed()).at(-1);
  } catch {
    return void 0;
  }
}
function onTestFunctionEnd(testInfo, callback) {
  const info = testInfo;
  const set = info._onDidFinishTestFunctionCallbacks;
  if (set && typeof set.add === "function") {
    set.add(callback);
    return true;
  }
  for (const key of ["_onDidFinishTestFunctionCallback", "_onDidFinishTestFunction"]) {
    if (!(key in info)) continue;
    const previous = info[key];
    info[key] = async () => {
      try {
        if (typeof previous === "function") await previous.call(info);
      } finally {
        await callback();
      }
    };
    return true;
  }
  return false;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  captureFailure,
  resolveOutputDir,
  setupPageListeners,
  withCapture
});
/*!
 * DOM node classes and DomService, ported from the Python DOM module of browser-use
 * (the browser-use/browser-use repository on GitHub, browser_use/dom/).
 * Copyright (c) 2024 Gregor Zunic. Licensed under the MIT License; the full text is in NOTICE.
 * Modifications Copyright 2026 Muuklabs Inc, licensed under the Apache License 2.0.
 */
