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

// src/reporter.ts
var reporter_exports = {};
__export(reporter_exports, {
  default: () => reporter_default,
  enrichFailureInfo: () => enrichFailureInfo
});
module.exports = __toCommonJS(reporter_exports);
var import_fs = __toESM(require("fs"), 1);
var import_path2 = __toESM(require("path"), 1);

// src/capture.ts
var import_path = __toESM(require("path"), 1);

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

// src/capture.ts
var CAPTURED = Symbol.for("amikoo-capture.captured");
function resolveOutputDir(testInfo, captureDir = process.env.AMIKOO_CAPTURE_DIR) {
  const root = captureDir || import_path.default.join("test-results", "amikoo-capture");
  const slug = testInfo.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "test";
  const id = String(testInfo.testId || "");
  const retry = testInfo.retry ? `-retry${testInfo.retry}` : "";
  return import_path.default.join(root, `${slug}${id ? "-" + id : ""}${retry}`);
}

// src/reporter.ts
var ATTACHMENT = "capture-failure_info.json";
function findFailingStep(steps, errors) {
  const failed = [];
  const walk = (list, cleanup) => {
    for (const step of list) {
      const inCleanup = cleanup || step.category === "hook" && step.title === "After Hooks";
      if ((step.category === "pw:api" || step.category === "expect") && step.error) failed.push({ step, cleanup: inCleanup });
      if (step.steps?.length) walk(step.steps, inCleanup);
    }
  };
  walk(steps, false);
  const first = errors[0]?.message ? normalizeError(errors[0].message) : "";
  const threw = first ? failed.filter((f) => normalizeError(f.step.error?.message ?? "") === first) : [];
  const inTest = failed.filter((f) => !f.cleanup);
  const pick = threw.at(-1) ?? inTest.at(-1) ?? failed.at(-1);
  return pick?.step ?? null;
}
var normalizeError = (msg) => stripAnsi(msg).trim();
var READABLE_ACTIONS = {
  "navigate to": "goto",
  "select option": "selectOption",
  "set input files": "setInputFiles",
  "double click": "dblclick",
  "wait for": "waitFor",
  "scroll into view": "scrollIntoViewIfNeeded",
  "select text": "selectText",
  "dispatch event": "dispatchEvent",
  "set checked": "setChecked",
  "press sequentially": "pressSequentially",
  "clear": "clear",
  "type": "type",
  "tap": "tap",
  "click": "click",
  "fill": "fill",
  "press": "press",
  "check": "check",
  "uncheck": "uncheck",
  "hover": "hover",
  "focus": "focus",
  "blur": "blur",
  "reload": "reload",
  "screenshot": "screenshot"
};
function extractActionFromStepTitle(title) {
  const locatorMatch = title.match(/^(?:locator|page|frame)\.(\w+)/);
  if (locatorMatch) return locatorMatch[1];
  const expectMatch = title.match(/expect\(.+?\)\.(?:not\.)?(\w+)/) ?? title.match(/^Expect "(\w+)"/);
  if (expectMatch) return expectMatch[1];
  const lower = title.toLowerCase();
  for (const phrase of Object.keys(READABLE_ACTIONS).sort((a, b) => b.length - a.length)) {
    if (lower === phrase || lower.startsWith(phrase + " ")) return READABLE_ACTIONS[phrase];
  }
  return "";
}
var LOCATOR_START = /(?:^|[^\w.$])((?:page\.|frame\.)?(?:locator|getBy(?:Role|Text|TestId|Label|Placeholder|AltText|Title)|frameLocator|internal:[\w-]+)\s*\()/;
function readBalancedLocator(text) {
  const m = LOCATOR_START.exec(text);
  if (!m) return "";
  const start = m.index + m[0].length - m[1].length;
  let i = start;
  let depth = 0;
  let quote = null;
  let inRegex = false;
  let end = -1;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (inRegex) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === "/") inRegex = false;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      continue;
    }
    if (c === "/" && depth > 0 && /[(,:\s]/.test(text[i - 1] ?? "")) {
      inRegex = true;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        const chain = /^\.\w+\s*\(/.exec(text.slice(end));
        if (chain) {
          i = end + chain[0].length - 1;
          depth = 1;
          continue;
        }
        break;
      }
    } else if (c === "\n" && depth === 0) break;
  }
  return end > 0 ? text.slice(start, end) : "";
}
function extractSelectorFromStep(step, errors) {
  const fromErrorText = (message) => {
    for (const line of stripAnsi(message).split("\n")) {
      const m = /(?:waiting for|^\s*Locator:)\s+(.*)$/.exec(line);
      if (!m) continue;
      const found = readBalancedLocator(m[1]);
      if (found) return found;
    }
    return "";
  };
  if (step) {
    const found = fromErrorText(step.error?.message ?? "") || readBalancedLocator(stripAnsi(step.title));
    if (found) return found;
  }
  for (const err of errors) {
    const found = fromErrorText(err.message ?? "");
    if (found) return found;
  }
  for (const err of errors) {
    const found = readBalancedLocator(stripAnsi(err.message ?? ""));
    if (found) return found;
  }
  return "";
}
function buildPwConsole(errors) {
  const parts = [];
  for (const err of errors) {
    if (err.message) parts.push(stripAnsi(err.message));
    if (err.snippet) parts.push(stripAnsi(err.snippet));
  }
  return parts.join("\n\n") || "";
}
function stripAnsi(str) {
  return str.replace(/\u001b\[[0-9;]*m/g, "");
}
function formatLocation(loc) {
  return `${import_path2.default.basename(loc.file)}:${loc.line}`;
}
function selectorDetailsFor(selector) {
  const m = /^(?:page\.|frame\.)?([\w:-]+)\s*\(\s*(?:(['"`])((?:\\.|(?!\2).)*)\2)?/.exec(selector);
  const method = m?.[1] ?? "locator";
  const value = m?.[3] !== void 0 ? m[3].replace(/\\(['"`])/g, "$1") : selector;
  return { raw: selector, method, value };
}
function extractTimeoutMs(msg) {
  if (!/timeout/i.test(msg)) return null;
  const match = msg.match(/(\d+)\s*ms/);
  return match ? parseInt(match[1], 10) : null;
}
function findFailureInfoPaths(test, result) {
  const paths = [];
  const attached = result.attachments.find((a) => a.name === ATTACHMENT && a.path && import_fs.default.existsSync(a.path));
  if (attached?.path) paths.push(attached.path);
  const own = import_path2.default.resolve(
    resolveOutputDir({ title: test.title, testId: test.id, retry: result.retry }),
    "failure_info.json"
  );
  if (own !== attached?.path && import_fs.default.existsSync(own)) paths.push(own);
  return paths;
}
function enrichFailureInfo(test, result) {
  const failureInfoPaths = findFailureInfoPaths(test, result);
  if (failureInfoPaths.length === 0) return;
  let existing;
  try {
    existing = JSON.parse(import_fs.default.readFileSync(failureInfoPaths[0], "utf8"));
  } catch {
    return;
  }
  const errors = result.errors;
  const failingStep = findFailingStep(result.steps, errors);
  const selector = extractSelectorFromStep(failingStep, errors);
  const action = failingStep ? extractActionFromStepTitle(failingStep.title) : "";
  const stepError = failingStep?.error?.message ? stripAnsi(failingStep.error.message) : null;
  const primaryError = errors[0]?.message ? stripAnsi(errors[0].message) : "";
  const error = stepError ?? primaryError;
  const errorFirstLine = error.split("\n")[0];
  let location = "";
  if (failingStep?.location) {
    location = formatLocation(failingStep.location);
  } else {
    for (const err of errors) {
      if (err.location) {
        location = formatLocation(err.location);
        break;
      }
    }
  }
  const context = errors.map((e) => stripAnsi(e.message ?? "")).filter(Boolean).join("\n\n");
  const pw_console = buildPwConsole(errors);
  const selectorDetails = selector ? selectorDetailsFor(selector) : null;
  const enrichedErrors = errors.map((err) => {
    const msg = stripAnsi(err.message ?? "");
    return {
      message: msg,
      stack: stripAnsi(err.stack ?? ""),
      pw_console: err.snippet ? stripAnsi(err.snippet) : null,
      isTimeout: /timeout/i.test(msg),
      timeoutMs: extractTimeoutMs(msg),
      causes: []
    };
  });
  const stepTestError = stepError ? errors.find((e) => normalizeError(e.message ?? "") === normalizeError(stepError)) ?? errors[0] : errors[0];
  const errorDetails = {
    message: error,
    stack: stepTestError?.stack ? stripAnsi(stepTestError.stack) : "",
    isTimeout: /timeout/i.test(error),
    timeoutMs: extractTimeoutMs(error),
    causes: existing.errorDetails?.causes ?? []
  };
  const merged = {
    ...existing,
    selector,
    action: action || (existing.action ?? ""),
    error: errorFirstLine,
    location,
    context,
    pw_console,
    selectorDetails,
    errorDetails,
    errors: enrichedErrors,
    _version: 3,
    _enrichedByReporter: true
  };
  const text = JSON.stringify(merged, null, 2);
  for (const p of failureInfoPaths) import_fs.default.writeFileSync(p, text);
}
var CaptureReporter = class {
  onTestEnd(test, result) {
    if (result.status !== "failed" && result.status !== "timedOut") return;
    try {
      enrichFailureInfo(test, result);
    } catch (e) {
      console.error("[amikoo-capture] could not enrich failure_info.json:", e);
    }
  }
  printsToStdio() {
    return false;
  }
};
var reporter_default = CaptureReporter;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  enrichFailureInfo
});
/*!
 * DOM node classes and DomService, ported from the Python DOM module of browser-use
 * (the browser-use/browser-use repository on GitHub, browser_use/dom/).
 * Copyright (c) 2024 Gregor Zunic. Licensed under the MIT License; the full text is in NOTICE.
 * Modifications Copyright 2026 Muuklabs Inc, licensed under the Apache License 2.0.
 */

module.exports = module.exports.default;
