/*!
 * Adapted from buildDomTree.js in browser-use (the browser-use/browser-use repository on GitHub).
 * Copyright (c) 2024 Gregor Zunic. Licensed under the MIT License; the full text is in NOTICE.
 * Modifications Copyright 2026 Muuklabs Inc, licensed under the Apache License 2.0.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

interface HighlightQueueItem {
  element: Element;
  index: number;
  rect: DOMRect;
  docLeft: number;
  docTop: number;
  parentIframe: HTMLIFrameElement | null;
  elementInfo: ElementInfo;
}

interface ElementInfo {
  tagName: string;
  className: string;
  id: string;
  href: string | null;
  textContent: string | undefined;
  xpath: string;
  isReference: boolean;
}

interface BadgePosition {
  x: number;
  y: number;
}

interface BuildDomTreeArgs {
  doHighlightElements?: boolean;
  focusHighlightIndex?: number;
  viewportExpansion?: number;
  debugMode?: boolean;
  // Wall-clock budget for the walk, in ms. Past it the walk stops descending and returns what it
  // has, flagged `truncated`, so a huge page yields a partial tree instead of an endless evaluate.
  // 0 or absent = no budget (the pre-2.3 behaviour).
  deadlineMs?: number;
}

interface BuildDomTreeResult {
  rootId: string;
  map: Record<string, NodeData>;
  perfMetrics?: PerfMetrics | null;
  truncated: boolean;
  walkedNodes: number;
  renderedBoxes: number;
  walkMs: number;
  renderMs: number;
}

interface NodeData {
  tagName?: string;
  type?: string;
  text?: string;
  attributes?: Record<string, string>;
  xpath?: string;
  children?: string[];
  isVisible?: boolean;
  isTopElement?: boolean;
  isInteractive?: boolean;
  isReference?: boolean;
  isInViewport?: boolean;
  highlightIndex?: number;
  shadowRoot?: boolean;
  viewportCoordinates?: Coordinates;
  pageCoordinates?: Coordinates;
  textContent?: string;
  childrenTags?: string[];
}

interface Coordinates {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PerfMetrics {
  buildDomTreeCalls: number;
  timings: Record<string, number>;
  cacheMetrics: {
    boundingRectCacheHits: number;
    boundingRectCacheMisses: number;
    computedStyleCacheHits: number;
    computedStyleCacheMisses: number;
    getBoundingClientRectTime: number;
    getComputedStyleTime: number;
    boundingRectHitRate: number;
    computedStyleHitRate: number;
    overallHitRate: number;
  };
  nodeMetrics: {
    totalNodes: number;
    processedNodes: number;
    skippedNodes: number;
  };
  buildDomTreeBreakdown: Record<string, any>;
}

interface DomCache {
  boundingRects: WeakMap<Element, DOMRect>;
  computedStyles: WeakMap<Element, CSSStyleDeclaration>;
  clearCache: () => void;
}

declare global {
  interface Window {
    _highlightQueue: HighlightQueueItem[];
    _badgePositions: BadgePosition[];
    _highlightScrollFrame: number | null;
    _amikooHighlightListeners?: { scroll: () => void; resize: () => void } | null;
    amikooCleanupHighlights: () => void;
    buildDomTreeMain: (args: BuildDomTreeArgs) => BuildDomTreeResult;
    renderAllHighlights: () => void;
    getEventListeners?: (el: Element) => Record<string, Array<{ listener: EventListener; useCapture: boolean }>>;
  }
}

if (!window._highlightQueue) window._highlightQueue = [];
if (!window._badgePositions) window._badgePositions = [];

// Removes the highlight overlay and the listeners a previous capture left on this page. Safe to
// call any number of times; the Node side calls it after the screenshots are taken.
function amikooCleanupHighlights(): void {
  try {
    const listeners = window._amikooHighlightListeners;
    if (listeners) {
      window.removeEventListener("scroll", listeners.scroll, true);
      window.removeEventListener("resize", listeners.resize);
      window._amikooHighlightListeners = null;
    }
    if (window._highlightScrollFrame) {
      cancelAnimationFrame(window._highlightScrollFrame);
      window._highlightScrollFrame = null;
    }
    document.getElementById("playwright-highlight-container")?.remove();
  } catch {
    // best effort: a page mid-navigation can throw here and there is nothing left to clean
  }
}

function buildDomTreeMain(args: BuildDomTreeArgs): BuildDomTreeResult {
  amikooCleanupHighlights();

  window._highlightQueue = [];
  window._badgePositions = [];
  window._highlightQueue.length = 0;
  window._badgePositions.length = 0;

  let {
    doHighlightElements = true,
    focusHighlightIndex = -1,
    viewportExpansion = 0,
    debugMode = false, 
    deadlineMs = 0,
  } = args;

  // Tracing for work on the walk itself, off unless debugMode. The page's console belongs to the
  // app: a capture's failure_info.json records it, and so does the trace.
  const debugLog = (level: 'log' | 'warn' | 'error', ...data: unknown[]): void => {
    if (debugMode) console[level](...data);
  };

  // Walk budget: checked every DEADLINE_CHECK_EVERY nodes so performance.now() stays off the hot path.
  const walkStart = performance.now();
  const walkDeadline = deadlineMs > 0 ? walkStart + deadlineMs : Infinity;
  const DEADLINE_CHECK_EVERY = 200;
  let walkedNodes = 0;
  let walkTruncated = false;
  let highlightIndex = 0; 

  try {
    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;
    const elementsAtCenter = document.elementsFromPoint(centerX, centerY);
    
    let hasBackdrop = false;
    
    for (const el of elementsAtCenter) {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      
      const bgColor = style.backgroundColor;
      const isBackdrop = (

        rect.width >= window.innerWidth * 0.99 &&
        rect.height >= window.innerHeight * 0.99 &&

        bgColor.includes('rgba') &&
        bgColor.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/) &&
        (() => {
          const match = bgColor.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
          if (!match) return false;
          const r = parseInt(match[1]);
          const g = parseInt(match[2]);
          const b = parseInt(match[3]);
          const a = parseFloat(match[4]);

          return (r < 100 && g < 100 && b < 100) && (a > 0.4 && a < 0.8);
        })()
      );
      
      if (isBackdrop) {
        hasBackdrop = true;
        debugLog('log', '[Modal detected - backdrop]:', el.tagName, el.className, 'bg:', bgColor);
        break;
      }
    }
    
    if (hasBackdrop) {
      viewportExpansion = 0;
    }
  } catch (e) {}

  const TIMING_STACK: Record<string, any> = {
    nodeProcessing: [],
    treeTraversal: [],
    highlighting: [],
    current: null
  };

  function pushTiming(type: string): void {
    TIMING_STACK[type] = TIMING_STACK[type] || [];
    (TIMING_STACK[type] as number[]).push(performance.now());
  }

  function popTiming(type: string): number {
    const start = (TIMING_STACK[type] as number[]).pop()!;
    const duration = performance.now() - start;
    return duration;
  }

  const PERF_METRICS = debugMode ? {
    buildDomTreeCalls: 0,
    timings: {
      buildDomTree: 0,
      highlightElement: 0,
      isInteractiveElement: 0,
      isElementVisible: 0,
      isTopElement: 0,
      isInExpandedViewport: 0,
      isTextNodeVisible: 0,
      getEffectiveScroll: 0,
    },
    cacheMetrics: {
      boundingRectCacheHits: 0,
      boundingRectCacheMisses: 0,
      computedStyleCacheHits: 0,
      computedStyleCacheMisses: 0,
      getBoundingClientRectTime: 0,
      getComputedStyleTime: 0,
      boundingRectHitRate: 0,
      computedStyleHitRate: 0,
      overallHitRate: 0,
    },
    nodeMetrics: {
      totalNodes: 0,
      processedNodes: 0,
      skippedNodes: 0,
    },
    buildDomTreeBreakdown: {
      totalTime: 0,
      totalSelfTime: 0,
      buildDomTreeCalls: 0,
      domOperations: {
        getBoundingClientRect: 0,
        getComputedStyle: 0,
      },
      domOperationCounts: {
        getBoundingClientRect: 0,
        getComputedStyle: 0,
      }
    }
  } as PerfMetrics : null;

  function measureTime<T extends (...args: any[]) => any>(fn: T): T {
    if (!debugMode) return fn;
    return function(this: any, ...args: any[]) {
      const start = performance.now();
      const result = fn.apply(this, args);
      const duration = performance.now() - start;
      return result;
    } as unknown as T;
  }

  function measureDomOperation<T>(operation: () => T, name: string): T {
    if (!debugMode) return operation();

    const start = performance.now();
    const result = operation();
    const duration = performance.now() - start;

    if (PERF_METRICS && name in PERF_METRICS!.buildDomTreeBreakdown.domOperations) {
      PERF_METRICS!.buildDomTreeBreakdown.domOperations[name] += duration;
      PERF_METRICS!.buildDomTreeBreakdown.domOperationCounts[name]++;
    }

    return result;
  }

  const DOM_CACHE = {
    boundingRects: new WeakMap(),
    computedStyles: new WeakMap(),
    clearCache: () => {
      DOM_CACHE.boundingRects = new WeakMap();
      DOM_CACHE.computedStyles = new WeakMap();
    }
  };

  function getCachedBoundingRect(element: Element): DOMRect | null {
    if (!element) return null;

    if (DOM_CACHE.boundingRects.has(element)) {
      if (debugMode && PERF_METRICS) {
        PERF_METRICS!.cacheMetrics.boundingRectCacheHits++;
      }
      return DOM_CACHE.boundingRects.get(element);
    }

    if (debugMode && PERF_METRICS) {
      PERF_METRICS!.cacheMetrics.boundingRectCacheMisses++;
    }

    let rect;
    if (debugMode) {
      const start = performance.now();
      rect = element.getBoundingClientRect();
      const duration = performance.now() - start;
      if (PERF_METRICS) {
        PERF_METRICS!.buildDomTreeBreakdown.domOperations.getBoundingClientRect += duration;
        PERF_METRICS!.buildDomTreeBreakdown.domOperationCounts.getBoundingClientRect++;
      }
    } else {
      rect = element.getBoundingClientRect();
    }

    if (rect) {
      DOM_CACHE.boundingRects.set(element, rect);
    }
    return rect;
  }

  function getCachedComputedStyle(element: Element): CSSStyleDeclaration | null {
    if (!element) return null;

    if (DOM_CACHE.computedStyles.has(element)) {
      if (debugMode && PERF_METRICS) {
        PERF_METRICS!.cacheMetrics.computedStyleCacheHits++;
      }
      return DOM_CACHE.computedStyles.get(element);
    }

    if (debugMode && PERF_METRICS) {
      PERF_METRICS!.cacheMetrics.computedStyleCacheMisses++;
    }

    let style;
    if (debugMode) {
      const start = performance.now();
      style = window.getComputedStyle(element);
      const duration = performance.now() - start;
      if (PERF_METRICS) {
        PERF_METRICS!.buildDomTreeBreakdown.domOperations.getComputedStyle += duration;
        PERF_METRICS!.buildDomTreeBreakdown.domOperationCounts.getComputedStyle++;
      }
    } else {
      style = window.getComputedStyle(element);
    }

    if (style) {
      DOM_CACHE.computedStyles.set(element, style);
    }
    return style;
  }

  function isUnderModalOrOverlay(element: Element): boolean {
    if (!element) return false;
    
    try {
      const rect = element.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      
      const elementsAtPoint = document.elementsFromPoint(centerX, centerY);

      for (let i = 0; i < elementsAtPoint.length; i++) {
        const el = elementsAtPoint[i];

        if (el === element || element.contains(el)) {
          break;
        }
        
        const style = getCachedComputedStyle(el);
        const zIndex = parseInt(style?.zIndex ?? '0') || 0;
        const position = style?.position ?? '';
        const classList = Array.from(el.classList);
        const id = el.id || '';

        const isModal = (
          (zIndex > 999) ||
          classList.some(cls =>
            cls.toLowerCase().includes('modal') ||
            cls.toLowerCase().includes('overlay') ||
            cls.toLowerCase().includes('backdrop') ||
            cls.toLowerCase().includes('dialog') ||
            cls.toLowerCase().includes('popup')
          ) ||
          id.toLowerCase().includes('modal') ||
          id.toLowerCase().includes('overlay') ||
          ((position === 'fixed' || position === 'absolute') &&
          (style?.backgroundColor.includes('rgba') ||
            parseFloat(style?.opacity ?? '1') < 1) &&
          (el as HTMLElement).offsetWidth > window.innerWidth * 0.5)
        );
        
        if (isModal) {
          return true;
        }
      }
      
      return false;
    } catch (e) {
      return false;
    }
  }

  function isElementFromIframe(element: Element): boolean {
    try {
      return element.ownerDocument !== window.document;
    } catch (e) {
      return false;
    }
  }

  function isInShadowDOM(element: Element): boolean {
    try {
      const root = element.getRootNode();
      return root && root !== document && root instanceof ShadowRoot;
    } catch (e) {
      return false;
    }
  }

  function isElementActuallyClickable(element: Element): boolean {
    if (!element) return false;
    
    try {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;

      const role = element.getAttribute('role');
      if (role && ['option', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'tab', 'radio', 'checkbox', 'treeitem', 'gridcell'].includes(role)) {
        const style = window.getComputedStyle(element);
        
        if (style?.display === 'none' || 
            style?.visibility === 'hidden' || 
            parseFloat(style?.opacity ?? '1') === 0) {
          return false;
        }
        
        const container = element.closest('[role="listbox"], [role="menu"], [role="tablist"], [role="radiogroup"], [role="tree"], [role="grid"]');
        if (container) {
          const containerStyle = window.getComputedStyle(container);
          if (containerStyle?.display === 'none' || 
              containerStyle?.visibility === 'hidden') {
            return false;
          }
        }
        
        return true;
      }

      const isInCurrentViewport = (
        rect.top < window.innerHeight &&
        rect.bottom > 0 &&
        rect.left < window.innerWidth &&
        rect.right > 0
      );
      
      if (!isInCurrentViewport) {
        return true;
      }
      
      const isFromIframe = isElementFromIframe(element);
      const isFromShadowDOM = isInShadowDOM(element);
      
      if (!isFromIframe && !isFromShadowDOM && isUnderModalOrOverlay(element)) {
        return false;
      }

      if (isInsideScrollableContainer(element)) {
        return true;
      }

      if (isFromIframe || isFromShadowDOM) {
        return true;
      }
      
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      
      const topElement = document.elementFromPoint(centerX, centerY);
      
      if (!topElement) return false;
      
      return element === topElement || element.contains(topElement);
    } catch (e) {
      return false;
    }
  }

  const DOM_HASH_MAP: Record<string, NodeData> = {};

  const ID = { current: 0 };

  const HIGHLIGHT_CONTAINER_ID = "playwright-highlight-container";

  // The HTML attributes of a form field hold its initial state: typing into an input changes its
  // `value` property, not its `value` attribute. Record what the field holds now, as the test left
  // it: `value` for inputs, textareas and selects, `checked` for checkboxes and radios. A password
  // field keeps only its length (`[masked: 8 characters]`): enough to tell an empty or cut-off
  // password from a wrong one. The capture is attached to the test results, so the project's
  // report and any reporter that uploads results get it.
  function recordLiveFormState(el: Element, attrs: Record<string, string>): void {
    const tag = el.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return;
    const field = el as HTMLInputElement;
    const type = (tag === 'input' ? field.type : '').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      if (field.checked) attrs['checked'] = 'true';
      else delete attrs['checked'];
      return;
    }
    if (type === 'file') return;
    if (typeof field.value !== 'string') return;
    // type="password", or a field the page marks as a password or one-time code (a shown
    // password is type="text" but keeps its autocomplete).
    const secret = type === 'password' || /\b(current-password|new-password|one-time-code)\b/i.test(field.getAttribute('autocomplete') || '');
    attrs['value'] = secret && field.value ? `[masked: ${field.value.length} characters]` : field.value;
  }

  const xpathCache = new WeakMap();

  let highlightElement = function(element: Element, index: number, parentIframe: HTMLIFrameElement | null = null, isReference: boolean = false): number {
    if (!element) return index;

    const rect = element.getBoundingClientRect();
    if (!rect) return index;

    const elementInfo = {
      tagName: element.tagName.toLowerCase(),
      className: element.className,
      id: element.id,
      href: element.getAttribute('href'),
      textContent: element.textContent?.trim().substring(0, 50), 
      xpath: getXPathTree(element, true),
      isReference: isReference
    };

    let iframeOffsetX = 0;
    let iframeOffsetY = 0;

    if (parentIframe) {
      const iframeRect = parentIframe.getBoundingClientRect();
      iframeOffsetX = iframeRect.left;
      iframeOffsetY = iframeRect.top;
    }

    const docLeft = rect.left + iframeOffsetX + window.pageXOffset;
    const docTop = rect.top + iframeOffsetY + window.pageYOffset;

    window._highlightQueue.push({
      element,
      index,
      rect,
      docLeft,
      docTop,
      parentIframe,
      elementInfo
    });

    return index + 1;
  }

  function getElementPosition(currentElement: Element): number {
    if (!currentElement.parentElement) {
      return 0;
    }

    const tagName = currentElement.nodeName.toLowerCase();

    const siblings = Array.from(currentElement.parentElement.children)
      .filter((sib) => sib.nodeName.toLowerCase() === tagName);

    if (siblings.length === 1) {
      return 0; 
    }

    const index = siblings.indexOf(currentElement) + 1;
    return index;
  }

  function getXPathTree(element: Element, stopAtBoundary: boolean = true): string {
    if (xpathCache.has(element)) return xpathCache.get(element)!;

    const segments = [];
    let currentElement: Element | null = element;

    while (currentElement && currentElement.nodeType === Node.ELEMENT_NODE) {

      if (
        stopAtBoundary &&
        (currentElement.parentNode instanceof ShadowRoot ||
          currentElement.parentNode instanceof HTMLIFrameElement)
      ) {
        break;
      }

      const position = getElementPosition(currentElement);
      const tagName = currentElement.nodeName.toLowerCase();
      const xpathIndex = position > 0 ? `[${position}]` : "";
      segments.unshift(`${tagName}${xpathIndex}`);

      currentElement = currentElement.parentNode as Element | null;
    }

    const result = segments.join("/");
    xpathCache.set(element, result);
    return result;
  }

  let isTextNodeVisible = function(textNode: Text): boolean {
    try {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      const rect = range.getBoundingClientRect();

      if (rect.width === 0 || rect.height === 0) {
        return false;
      }

      const isInViewport = !(
        rect.bottom < -viewportExpansion ||
        rect.top > window.innerHeight + viewportExpansion ||
        rect.right < -viewportExpansion ||
        rect.left > window.innerWidth + viewportExpansion
      ) || viewportExpansion === -1;

      const parentElement = textNode.parentElement;
      if (!parentElement) return false;

      try {
        return isInViewport && parentElement.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        });
      } catch (e) {

        const style = window.getComputedStyle(parentElement);
        return isInViewport &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          style.opacity !== '0';
      }
    } catch (e) {
      debugLog('warn', 'Error checking text node visibility:', e);
      return false;
    }
  }

  function isElementAccepted(element: Element): boolean {
    if (!element || !element.tagName) return false;

    const alwaysAccept = new Set([
      "body", "div", "main", "article", "section", "nav", "header", "footer",
      "g", "svg", "text"
    ]);
    const tagName = element.tagName.toLowerCase();

    if (alwaysAccept.has(tagName)) return true;

    const leafElementDenyList = new Set([
      "svg",
      "script",
      "style",
      "link",
      "meta",
      "noscript",
      "template",
    ]);

    return !leafElementDenyList.has(tagName);
  }

  let isElementVisible = function(element: HTMLElement): boolean {

    if (element.tagName.toLowerCase() === 'input' && element.hasAttribute('role')) {
      const style = getCachedComputedStyle(element);
      const isVisible = style ? style.display !== 'none' && style.visibility !== 'hidden' : false;

      return isVisible;
    }

    const style = getCachedComputedStyle(element);
    if (!style) return false;
  
    const isVisible = (
      element.offsetWidth > 0 &&
      element.offsetHeight > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none"
    );
  
    if (!isVisible) return false;
  
    //! Intentional, keep it: .submenu-wrapper and slider-in are class names from specific apps
    //! the capture is used with, not from browser-use.
    const submenuWrapper = element.closest('.submenu-wrapper');
    if (submenuWrapper && !submenuWrapper.classList.contains('slider-in')) {
      return false;
    }

    if (!isElementActuallyClickable(element)) {
      return false;
    }

    if (!isVisible) {
      return false;
    }

    return true;
  }

  let isInteractiveElement = function(element: HTMLElement): boolean {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }

    const r = (element.getAttribute("role") || "").toLowerCase();
    if (r === "presentation" || r === "none") {
      return false;
    }

    const tagName1 = element.tagName.toLowerCase();

    if (tagName1 === "div" || tagName1 === "span") {
      const inputs = element.querySelectorAll("input, select, textarea");
      const buttons = element.querySelectorAll("button, a[href], [role='button']");
      
      if (inputs.length > 0 && buttons.length === 0) {
        
        const hasInteractiveARIA = Array.from(inputs).some(input => 
          input.hasAttribute('role') || 
          input.hasAttribute('aria-autocomplete') ||
          input.hasAttribute('aria-haspopup') ||
          input.hasAttribute('aria-expanded')
        );
        
        if (hasInteractiveARIA) {
          return true;
        }

        const hasExplicitAction = (
          element.hasAttribute('onclick') ||
          (element as HTMLElement).onclick ||
          element.hasAttribute('ng-click') ||
          element.hasAttribute('@click')
        );
        
        const hasUniqueRole = (
          element.getAttribute('role') && 
          ['combobox', 'radiogroup', 'search'].includes(element.getAttribute('role') as string)
        );

        if (!hasExplicitAction && !hasUniqueRole) {
          return false;
        }
      }
    }

    function doesElementHaveInteractivePointer(element: Element): boolean {
      if (element.tagName.toLowerCase() === "html") return false;
      const style = window.getComputedStyle(element);

      let interactiveCursors = ["pointer", "move", "text", "grab", "cell"];

      if (interactiveCursors.includes(style.cursor)) return true;

      return false;
    }

    let isInteractiveCursor = doesElementHaveInteractivePointer(element);

    if (isInteractiveCursor) {
      return true;
    }

    if (
      element.tagName.toLowerCase() === "div" &&
      element.querySelector(":scope > input[role='combobox'], :scope > input[aria-autocomplete='list'], :scope > input[type='file']")
    ) {
      return true; 
    }

    if (
      element.tagName.toLowerCase() === "input" &&
      (element as HTMLInputElement).type === "checkbox"
    ) {
      return true;
    }

    const isCookieBannerElement =
      (typeof element.closest === 'function') && (
        element.closest('[id*="onetrust"]') ||
        element.closest('[class*="onetrust"]') ||
        element.closest('[data-nosnippet="true"]') ||
        element.closest('[aria-label*="cookie"]')
      );

    if (isCookieBannerElement) {
      
      if (
        element.tagName.toLowerCase() === 'button' ||
        element.getAttribute('role') === 'button' ||
        (element as HTMLElement).onclick ||
        element.getAttribute('onclick') ||
        (element.classList && (
          element.classList.contains('ot-sdk-button') ||
          element.classList.contains('accept-button') ||
          element.classList.contains('reject-button')
        )) ||
        element.getAttribute('aria-label')?.toLowerCase().includes('accept') ||
        element.getAttribute('aria-label')?.toLowerCase().includes('reject')
      ) {
        return true;
      }
    }

    const interactiveElements = new Set([
      "a", "button", "details", "embed", "input", "menu", "menuitem",
      "object", "select", "textarea", "canvas", "summary", "dialog",
      "banner"
    ]);

    const interactiveRoles = new Set(['button-icon', 'dialog', 'button-text-icon-only', 'treeitem', 'alert', 'grid', 'progressbar', 'radio', 'checkbox', 'menuitem', 'option', 'switch', 'dropdown', 'scrollbar', 'combobox', 'a-button-text', 'button', 'region', 'textbox', 'tabpanel', 'tab', 'click', 'button-text', 'spinbutton', 'a-button-inner', 'link', 'menu', 'slider', 'listbox', 'a-dropdown-button', 'button-icon-only', 'searchbox', 'menuitemradio', 'tooltip', 'tree', 'menuitemcheckbox']);

    const tagName = element.tagName.toLowerCase();
    const role = element.getAttribute("role");
    const ariaRole = element.getAttribute("aria-role");
    const tabIndex = element.getAttribute("tabindex");

    //! Intentional, keep it: address-input__container__input comes from early browser-use;
    //! nav-btn and pull-left are class names from specific apps the capture is used with.
    const hasAddressInputClass = element.classList && (
      element.classList.contains("address-input__container__input") ||
      element.classList.contains("nav-btn") ||
      element.classList.contains("pull-left")
    );

    if (tagName === "img" || tagName === "svg") {
      const hasOwnAction =
        element.hasAttribute('onclick') || typeof (element as HTMLElement).onclick === 'function' ||
        element.hasAttribute('tabindex') ||
        element.closest('a, button, [role="button"]') === element; 

      if (!hasOwnAction) return false;
    }

    if (
      tagName === "div" &&
      (role === "menu" || role === "menuitem") &&
      !element.hasAttribute("onclick") &&
      !element.getAttribute("onclick") &&
      !element.hasAttribute("ng-click") &&
      !element.hasAttribute("@click") &&
      !element.hasAttribute("v-on:click") &&
      !element.hasAttribute("tabindex") &&
      Object.keys(getEventListeners(element) || {}).length === 0
    ) {
      return false;
    }

    if (
      element.tagName.toLowerCase() === "div" &&
      element.getAttribute("role") === "tabpanel"
    ) {
      return false;
    }

    if (element.classList && (
      element.classList.contains("button") ||
      element.classList.contains('dropdown-toggle') ||
      element.getAttribute('data-index') ||
      element.getAttribute('data-toggle') === 'dropdown' ||
      element.getAttribute('aria-haspopup') === 'true'
    )) {
      return true;
    }

    if (element.classList) {
      const hasInteractiveClass = Array.from(element.classList).some(cls =>
        cls.toLowerCase().includes('selectable') ||
        cls.toLowerCase().includes('clickable') ||
        cls.toLowerCase().includes('interactive')
      );

      if (hasInteractiveClass) {
        return true;
      }
    }

    if (
      element.hasAttribute('data-href') ||
      element.hasAttribute('data-url') ||
      element.hasAttribute('data-link') ||
      element.hasAttribute('data-action')
    ) {
      return true;
    }

    //! Intentional, keep it: div.item inside .listItem matches class names from specific apps
    //! the capture is used with, not from browser-use.
    if (
      tagName === "div" &&
      element.classList.contains("item") &&
      element.closest(".listItem") &&
      element.textContent.trim().length > 0
    ) {
      return true;
    }

    const hasInteractiveRole =
      hasAddressInputClass ||
      interactiveElements.has(tagName) ||
      interactiveRoles.has(role as string) ||
      interactiveRoles.has(ariaRole as string) ||
      (tabIndex !== null &&
        tabIndex !== "-1" &&
        element.parentElement?.tagName.toLowerCase() !== "body") ||
      element.getAttribute("data-action") === "a-dropdown-select" ||
      element.getAttribute("data-action") === "a-dropdown-button";

    if (hasInteractiveRole) return true;

    const isCookieBanner =
      element.id?.toString().toLowerCase().includes('cookie') ||
      element.id?.toString().toLowerCase().includes('consent') ||
      element.id?.toString().toLowerCase().includes('notice') ||
      (element.classList && (
        element.classList.contains('otCenterRounded') ||
        element.classList.contains('ot-sdk-container')
      )) ||
      element.getAttribute('data-nosnippet') === 'true' ||
      element.getAttribute('aria-label')?.toString().toLowerCase().includes('cookie') ||
      element.getAttribute('aria-label')?.toString().toLowerCase().includes('consent') ||
      (element.tagName.toLowerCase() === 'div' && (
        element.id?.toString().toLowerCase().includes('onetrust') ||
        (element.classList && (
          element.classList.contains('onetrust') ||
          element.classList.contains('cookie') ||
          element.classList.contains('consent')
        ))
      ));

    if (isCookieBanner) return true;

    const isInCookieBanner = typeof element.closest === 'function' && element.closest(
      '[id*="cookie"],[id*="consent"],[class*="cookie"],[class*="consent"],[id*="onetrust"]'
    );

    if (isInCookieBanner && (
      element.tagName.toLowerCase() === 'button' ||
      element.getAttribute('role') === 'button' ||
      (element.classList && element.classList.contains('button')) ||
      (element as HTMLElement).onclick ||
      element.getAttribute('onclick')
    )) {
      return true;
    }

    const hasClickHandler =
      (element as HTMLElement).onclick !== null ||
      element.getAttribute("onclick") !== null ||
      element.hasAttribute("ng-click") ||
      element.hasAttribute("@click") ||
      element.hasAttribute("v-on:click");

    function getEventListeners(el: Element): Record<string, Array<{ listener: EventListener; useCapture: boolean }>> {
      try {
        return window.getEventListeners?.(el) || {};
      } catch (e) {
        const listeners = {};
        const eventTypes = [
          "click",
          "mousedown",
          "mouseup",
          "touchstart",
          "touchend",
          "keydown",
          "keyup",
          "focus",
          "blur",
        ];

        for (const type of eventTypes) {
          const handler = (el as any)[`on${type}`];
          if (handler) {
            (listeners as Record<string, any[]>)[type] = [{ listener: handler, useCapture: false }];
          }
        }
        return listeners;
      }
    }

    const listeners = getEventListeners(element);
    const hasClickListeners: boolean =
      !!(listeners &&
      (listeners.click?.length > 0 ||
        listeners.mousedown?.length > 0 ||
        listeners.mouseup?.length > 0 ||
        listeners.touchstart?.length > 0 ||
        listeners.touchend?.length > 0));

    const hasAriaProps =
      element.hasAttribute("aria-expanded") ||
      element.hasAttribute("aria-pressed") ||
      element.hasAttribute("aria-selected") ||
      element.hasAttribute("aria-checked");

    const isContentEditable = !!(element.getAttribute("contenteditable") === "true" ||
      (element as HTMLElement).isContentEditable ||
      element.id === "tinymce" ||
      element.classList.contains("mce-content-body") ||
      (element.tagName.toLowerCase() === "body" && element.getAttribute("data-id")?.startsWith("mce_")));

    const isDraggable =
      (element as HTMLElement).draggable || element.getAttribute("draggable") === "true";

    if (
      element.tagName.toLowerCase() === "div" &&
      element.classList.contains("item") &&
      element.querySelectorAll("a, button, input, select, textarea, [role], [onclick], [tabindex]").length > 0
    ) {
      return false;
    }

    const tag = element.tagName.toLowerCase();
    //! Intentional, keep it: .menu-item-name and .app-icon below are class names from specific
    //! apps the capture is used with, not from browser-use.
    if (
      (tag === "div" || tag === "main") &&
      !element.hasAttribute("onclick") &&
      !element.hasAttribute("role") &&
      !element.hasAttribute("tabindex") &&
      !(element as HTMLElement).isContentEditable &&
      element.getAttribute("contenteditable") !== "true" &&
      [...element.attributes].filter(attr => attr.name.startsWith("aria-")).length === 0 &&
      !Array.from(element.classList).some(cls =>
        cls.includes("clickable") || cls.includes("menu") || cls.includes("interactive") || cls.includes("item")
      ) &&
      !Array.from(element.children).some(child =>
        child.matches?.("svg, use, .icon, .menu-item-name, .app-icon")||
        (child.tagName === "DIV" && child.textContent.trim().length > 0) 
      )
    ) {
      return false;
    }

    const containerIds = ['root', 'app', 'main-container', 'app-container'];
    const containerClasses = ['main-wrapper', 'page-container', 'app-root'];

    if (
      (containerIds.includes(element.id?.toLowerCase()) ||
      Array.from(element.classList).some(cls => containerClasses.includes(cls.toLowerCase())))
    ) {
      return false;
    }

    if (tagName === "option" && !(element as HTMLOptionElement).disabled) {
      return true;
    }

    //! Intentional, keep it: td.virtual-folder-* are class names from specific apps the capture
    //! is used with, not from browser-use.
    if (
      element.tagName.toLowerCase() === "td" &&
      element.classList.contains("virtual-folder-option") &&
      (
        element.classList.contains("selected-virtual-folder") ||
        element.classList.contains("btn-primary") ||
        element.classList.contains("with-folder-icon") ||
        element.classList.contains("virtual-folder-filter")
      )
    ) {
      return true;
    }

    return (
      hasAriaProps ||
      hasClickHandler ||
      hasClickListeners ||
      isDraggable ||
      isContentEditable
    );
  }

  function isReferenceElement(element: Element): boolean {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }

    const tagName = element.tagName.toLowerCase();
    const textContent = element.textContent?.trim() || '';

    if (textContent.length < 3) {
      return false;
    }

    const directText = Array.from(element.childNodes)
      .filter(node => node.nodeType === Node.TEXT_NODE)
      .map(node => (node.textContent || '').trim())
      .join(' ');

    if (directText.length >= 3) {
      return true;
    }

    const role = element.getAttribute('role');
    const classList = Array.from(element.classList || []);

    if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tagName)) {
      return true;
    }

    if (tagName === 'th' || tagName === 'caption') {
      return true;
    }

    if (tagName === 'text') {
      return true;
    }

    if (role === 'alert' || role === 'status') {
      return true;
    }

    if (element.hasAttribute('data-testid') || 
        element.hasAttribute('data-test') || 
        element.hasAttribute('data-cy')) {
      return true;
    }

    if (role === 'navigation' && element.getAttribute('aria-label')?.toLowerCase().includes('breadcrumb')) {
      return true;
    }

    return false;
  }

  function isInsideScrollableContainer(el: Element): boolean {
    let parent: HTMLElement | null = el.parentElement;
    while (parent && parent !== document.body) {
      const style = getCachedComputedStyle(parent);
      if (!style) { parent = parent.parentElement; continue; }
      const overflowY = style.overflowY;
      const overflowX = style.overflowX;
      const height = (parent as HTMLElement).offsetHeight;
      const scrollableContent = (parent as HTMLElement).scrollHeight > (parent as HTMLElement).clientHeight;
      const classList = Array.from(parent.classList);

      const isVerticallyScrollable =
        overflowY === 'auto' || overflowY === 'scroll' || scrollableContent;

      const isLikelySidebar = classList.some(cls =>
        cls.toLowerCase().includes('menu') ||
        cls.toLowerCase().includes('sidebar') ||
        cls.toLowerCase().includes('nav')
      );

      if (isVerticallyScrollable && height > 150 && (isLikelySidebar || scrollableContent) && overflowX !== 'scroll') {
        return true;
      }

      parent = parent.parentElement;
    }
    return false;
  }

  let isTopElement = function(element: Element): boolean {
    const rect = getCachedBoundingRect(element);
    if (!rect) return false;
    const tagName = (element as HTMLElement).tagName.toLowerCase();

    if (
      tagName === "div" &&
      (element as HTMLElement).querySelector(":scope > input[role='combobox'], :scope > input[aria-autocomplete='list'], :scope > input[type='file']")
    ) {
      return true;
    }

    const isInViewport = (
      rect!.left < window.innerWidth &&
      rect!.right > 0 &&
      rect!.top < window.innerHeight &&
      rect!.bottom > 0
    );

    if (!isInViewport) {
      return true;
    }

    let doc = element.ownerDocument;

    if (doc !== window.document) {
      return true;
    }

    const shadowRoot = element.getRootNode();
    if (shadowRoot instanceof ShadowRoot) {
      const centerX = rect!.left + rect!.width / 2;
      const centerY = rect!.top + rect!.height / 2;

      try {
        const topEl = measureDomOperation(
          () => shadowRoot.elementFromPoint(centerX, centerY),
          'elementFromPoint'
        );
        if (!topEl) return false;

        let current: Element | null = topEl;
        while (current && current !== (shadowRoot as unknown as Element)) {
          if (current === element) return true;
          current = current.parentElement;
        }
        return false;
      } catch (e) {
        return true;
      }
    }

    if (isInsideScrollableContainer(element)) {
      return true;
    }

    const centerX = rect!.left + rect!.width / 2;
    const centerY = rect!.top + rect!.height / 2;

    try {
      const topEl = document.elementFromPoint(centerX, centerY);
      if (!topEl) return false;

      let current: Element | null = topEl;
      while (current && current !== document.documentElement) {
        if (current === element) return true;
        current = current.parentElement;
      }
      return false;
    } catch (e) {
      return true;
    }
  }

  let isInExpandedViewport = function(element: Element, viewportExpansion: number): boolean {
    if (viewportExpansion === -1) {
      return true;
    }

    const rect = getCachedBoundingRect(element);

    const style = getCachedComputedStyle(element);
    if (style?.position === 'fixed') {
      return true;
    }
    
    let parent: HTMLElement | null = element.parentElement;
    while (parent && parent !== document.body) {
      const parentStyle = getCachedComputedStyle(parent);
      if (parentStyle?.position === 'fixed') {
        return true;
      }
      parent = parent.parentElement;
    }

    return !(
      rect!.bottom < -viewportExpansion ||
      rect!.top > window.innerHeight + viewportExpansion ||
      rect!.right < -viewportExpansion ||
      rect!.left > window.innerWidth + viewportExpansion
    );
  }

  let getEffectiveScroll = function(element: Element): { scrollX: number; scrollY: number } {
    let currentEl: Element | null = element;
    let scrollX = 0;
    let scrollY = 0;

    return measureDomOperation<{ scrollX: number; scrollY: number }>(() => {
      while (currentEl && currentEl !== document.documentElement) {
        if ((currentEl as HTMLElement).scrollLeft || (currentEl as HTMLElement).scrollTop) {
          scrollX += (currentEl as HTMLElement).scrollLeft;
          scrollY += (currentEl as HTMLElement).scrollTop;
        }
        currentEl = (currentEl as HTMLElement).parentElement as Element | null;
      }

      scrollX += window.scrollX;
      scrollY += window.scrollY;

      return { scrollX, scrollY };
    }, 'scrollOperations');
  }

  function isElementDistinctInteraction(element: Element): boolean {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }

    const tagName = element.tagName.toLowerCase();
    const role = element.getAttribute('role');

    if (tagName === 'input' && (role === 'combobox' || role === 'searchbox' || role === 'listbox')) {
      return true;
    }

    if (tagName === 'button') {
      return true;
    }
    
    if (tagName === 'a' && element.hasAttribute('href')) {
      return true;
    }
    
    if (['input', 'select', 'textarea'].includes(tagName)) {
      return true;
    }

    if (tagName === 'li') {
      const parentList = element.closest('ul, ol');
      if (parentList) {
        const parentRole = parentList.getAttribute('role');
        
        if (parentRole && ['tree', 'menu', 'listbox', 'tablist', 'radiogroup', 'grid'].includes(parentRole)) {
          return true;
        }
      }
      
      if (role) {
        return true;
      }
    }

    if (tagName === "div" || tagName === "span") {
      
      const hasARIAInput = element.querySelector(
        ":scope > input[role='combobox'], " +
        ":scope > * > input[role='combobox'], " +
        ":scope > * > * > input[role='combobox'], " +
        ":scope > input[aria-autocomplete='list'], " +
        ":scope > * > input[aria-autocomplete='list'], " +
        ":scope > input[type='file'], " +
        ":scope > * > input[type='file']"
      );
      
      if (hasARIAInput) {
        
        const parent = element.parentElement;
        if (parent && (parent.tagName.toLowerCase() === 'div' || parent.tagName.toLowerCase() === 'span')) {
          const parentHasInput = parent.querySelector(
            ":scope > input[role='combobox'], " +
            ":scope > * > input[role='combobox'], " +
            ":scope > * > * > input[role='combobox']"
          );
          if (parentHasInput === hasARIAInput) {
            return false; 
          }
        }
        return true;
      }
    }

    if (tagName === 'i' || tagName === 'svg') {
      const style = window.getComputedStyle(element);
      const parent = element.parentElement;

      const hasDataToggle = element.hasAttribute('data-toggle') || 
                            element.hasAttribute('data-target');
      
      const hasInteractiveClassIcon = element.classList.contains('selectable') ||
                                  element.classList.contains('collapsed') ||
                                  element.classList.contains('clickable');
      
      const hasClickHandlerIcon = element.hasAttribute('onclick') || 
                            parent?.hasAttribute('onclick') ||
                            (element as HTMLElement).onclick !== null;

      if (hasDataToggle || hasInteractiveClassIcon || hasClickHandlerIcon) {
        return true;
      }

      const hasPointerCursor = style.cursor === 'pointer';
      if (!hasPointerCursor) return false;
      
      const hasInteractiveClass = parent?.classList.contains('reset-link') ||
                                  parent?.classList.contains('clickable-icon') ||
                                  parent?.classList.contains('btn') ||
                                  parent?.classList.contains('button');
      
      const hasClickHandler = element.hasAttribute('onclick') || 
                            parent?.hasAttribute('onclick') ||
                            (element as HTMLElement).onclick !== null;
      
      const hasTooltip = element.hasAttribute('ngbtooltip') || 
                        element.hasAttribute('title') ||
                        element.hasAttribute('aria-label');
      
      if (hasPointerCursor && (hasInteractiveClass || hasClickHandler || hasTooltip)) {
        return true;
      }
      
      return false;
    }

    if (
      tagName === "div" &&
      element.querySelector(":scope > input[role='combobox'], :scope > input[aria-autocomplete='list'], :scope > input[type='file']")
    ) {
      return true;
    }

    if (tagName === 'iframe') {
      return true;
    }

    if (tagName === 'div' || tagName === 'span') {
      const style = window.getComputedStyle(element);

      if (style.cursor === 'pointer') {
        
        const hasContent = element.textContent.trim().length > 0;
        const rect = element.getBoundingClientRect();
        const hasReasonableSize = rect.width > 30 && rect.height > 20;
        
        if (hasContent && hasReasonableSize) {
          return true;
        }
      }
    }

    const parent = element.parentElement;
    if (parent && parent !== document.body) {
      const parentStyle = window.getComputedStyle(parent);
      const parentIsInteractive = (
        parentStyle.cursor === 'pointer' ||
        parent.hasAttribute('onclick') ||
        parent.onclick !== null ||
        (parent.hasAttribute('tabindex') && parent.getAttribute('tabindex') !== '-1')
      );

      if (parentIsInteractive) {
        
        const interactiveChildren = Array.from(parent.children).filter(child => {
          const childTag = child.tagName.toLowerCase();
          const childRole = child.getAttribute('role');
          const isInteractiveIcon = (childTag === 'i' || childTag === 'svg') &&
                              window.getComputedStyle(child).cursor === 'pointer';

          return (
            childTag === 'button' ||
            childTag === 'a' ||
            childTag === 'input' ||
            childTag === 'select' ||
            childTag === 'textarea' ||
            (childRole && ['button', 'link', 'menuitem'].includes(childRole)) ||
            child.hasAttribute('onclick') ||
            (child as HTMLElement).onclick !== null ||
            isInteractiveIcon
          );
        });

        if (interactiveChildren.length === 1 && interactiveChildren[0] === element) {
          const hasUniqueAction = (
            element.hasAttribute('onclick') ||
            (element as HTMLElement).onclick !== null ||
            element.hasAttribute('ng-click') ||
            element.hasAttribute('@click') ||
            element.hasAttribute('v-on:click') ||
            (tagName === 'a' && element.hasAttribute('href') &&
            element.getAttribute('href') !== 'javascript:void(0)' &&
            element.getAttribute('href') !== '#') ||
            ((tagName === 'i' || tagName === 'svg') && 
              window.getComputedStyle(element).cursor === 'pointer' &&
              (element.hasAttribute('onclick') ||
                element.hasAttribute('ngbtooltip') ||
                element.parentElement?.classList.contains('reset-link')))
          );

          if (!hasUniqueAction) {
            return false;
          }
        }
      }
    }

    if (DISTINCT_INTERACTIVE_TAGS.has(tagName)) {
      return true;
    }

    if (role && INTERACTIVE_ROLES.has(role)) {
      return true;
    }

    if ((element as HTMLElement).isContentEditable || element.getAttribute('contenteditable') === 'true') {
      return true;
    }

    if (element.hasAttribute('data-testid') || element.hasAttribute('data-cy') || element.hasAttribute('data-test')) {
      return true;
    }

    if (element.hasAttribute('onclick') || typeof (element as HTMLElement).onclick === 'function') {
      return true;
    }

    try {
      if (typeof window.getEventListeners === 'function') {
        const listeners = window.getEventListeners!(element);
        const interactionEvents = ['mousedown', 'mouseup', 'keydown', 'keyup', 'submit', 'change', 'input', 'focus', 'blur'];
        for (const eventType of interactionEvents) {
          if (listeners[eventType] && listeners[eventType].length > 0) {
            return true;
          }
        }
      } else {
        const commonEventAttrs = ['onmousedown', 'onmouseup', 'onkeydown', 'onkeyup', 'onsubmit', 'onchange', 'oninput', 'onfocus', 'onblur'];
        if (commonEventAttrs.some(attr => element.hasAttribute(attr))) {
          return true;
        }
      }
    } catch (e) {
      
    }

    return false;
  }

  function handleHighlighting(nodeData: NodeData, node: HTMLElement, parentIframe: HTMLIFrameElement | null, isParentHighlighted: boolean): boolean {
    const tag = node.tagName.toLowerCase();
    const id = node.id || "";
    const cls = (node.className || "").toString().slice(0, 150);

    if (!nodeData.isInteractive) {
      
      return false;
    }

    if (tag === "div" || tag === "span") {
      const directInputs = Array.from(node.children).filter(child => 
        ['input', 'textarea', 'select'].includes(child.tagName.toLowerCase())
      );
      
      if (directInputs.length > 0) {
        
        const hasVisibleInput = directInputs.some(input => {
          try {
            const inputStyle = window.getComputedStyle(input);
            const inputRect = input.getBoundingClientRect();
            return (
              inputStyle.display !== 'none' &&
              inputStyle.visibility !== 'hidden' &&
              parseFloat(inputStyle.opacity) > 0 &&
              inputRect.width > 0 &&
              inputRect.height > 0
            );
          } catch (e) {
            return false;
          }
        });

        if (hasVisibleInput) {
          
          return false;
        } else {
          
        }
      }
    }

    if (isParentHighlighted && node.tagName.toLowerCase() === "input") {
      
      isParentHighlighted = false;
    }

    if (
      tag === "div" &&
      node.getAttribute("role") === "dialog" &&
      node.classList.contains("b-sidebar")
    ) {
      
      return false;
    }

    let shouldHighlight = false;
    if (!isParentHighlighted) {
      shouldHighlight = true;
    } else if (isElementDistinctInteraction(node)) {
      shouldHighlight = true;
    }

    if (shouldHighlight) {
      nodeData.isInViewport = isInExpandedViewport(node, viewportExpansion);

      if (nodeData.isInViewport) {
        const rect = node.getBoundingClientRect();
        debugLog('log', `[handleHighlighting] rect={x:${rect.x.toFixed(1)}, y:${rect.y.toFixed(1)}, w:${rect.width.toFixed(1)}, h:${rect.height.toFixed(1)}}`);

        if (rect.width < 5 || rect.height < 5) {
          if (!(node.tagName.toLowerCase() === 'input' && node.hasAttribute('role'))) {
            
            return false;
          }
        }

        const isInCurrentViewport =
          rect.top < window.innerHeight &&
          rect.bottom > 0 &&
          rect.left < window.innerWidth &&
          rect.right > 0;

        if (!isInCurrentViewport && viewportExpansion === 0) {
          
          return false;
        }

        try {
          const style = window.getComputedStyle(node);
          const opacity = parseFloat(style.opacity);
          const visibility = style.visibility;
          const display = style.display;

          if (opacity === 0) {
            if (!(node.tagName.toLowerCase() === 'input' && node.hasAttribute('role'))) {
              
              return false;
            }
          }

        } catch (e) {
          
          return false;
        }

        nodeData.highlightIndex = highlightIndex++;

        if (doHighlightElements) {
          if (focusHighlightIndex >= 0) {
            if (focusHighlightIndex === nodeData.highlightIndex) {
              
              highlightElement(node, nodeData.highlightIndex, parentIframe, false);
            } else {
              
            }
          } else {
            
            highlightElement(node, nodeData.highlightIndex, parentIframe, false);
          }
          return true;
        } else {
          
        }
      } else {
        
      }
    } else {
      
    }

    return false;
  }

  const DISTINCT_INTERACTIVE_TAGS = new Set([
    'a', 'button', 'input', 'select', 'textarea', 'summary', 'details', 'label', 'option'
  ]);
  const INTERACTIVE_ROLES = new Set([
    'button', 'link', 'menuitem', 'menuitemradio', 'menuitemcheckbox',
    'radio', 'checkbox', 'tab', 'switch', 'slider', 'spinbutton',
    'combobox', 'searchbox', 'textbox', 'listbox', 'option', 'scrollbar'
  ]);

  function isNodeEffectivelyHidden(node: Element): boolean {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;

    if (node.tagName?.toLowerCase() === 'input' && node.hasAttribute('role')) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return true;
      }
      return false;
    }

    if ((node as HTMLElement).shadowRoot) {
      debugLog('log', 'Keeping element with shadow root:', node.tagName);
      return false;
    }

    const tagName = node.tagName.toLowerCase();
    if (tagName.includes('-')) {
      debugLog('log', 'Keeping custom element (web component):', node.tagName);
      return false;
    }

    const rect = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);

    const isZeroSize = rect.width === 0 || rect.height === 0;
    const isFullyTransparent = parseFloat(style.opacity) === 0;
    const isDisplayNone = style.display === "none";
    const isVisibilityHidden = style.visibility === "hidden";
    const isPointerNone = style.pointerEvents === "none";

    const role = (node.getAttribute("role") || "").toLowerCase();
    const isModalOrOverlay =
      role === "dialog" ||
      role === "alertdialog" ||
      node.hasAttribute("aria-modal") ||
      (style.position === "fixed" && parseInt(String(style.zIndex || 0)) > 1000);

    if (isModalOrOverlay && isPointerNone) {
      const hasVisibleChild = Array.from(node.querySelectorAll("*")).some(child => {
        try {
          const cs = getComputedStyle(child);
          const r = child.getBoundingClientRect();
          return (
            r.width > 0 &&
            r.height > 0 &&
            parseFloat(cs.opacity) > 0 &&
            cs.visibility !== "hidden" &&
            cs.display !== "none"
          );
        } catch {
          return false;
        }
      });
      if (hasVisibleChild) return false;
    }

    if (isDisplayNone || isVisibilityHidden || isFullyTransparent) return true;

    if (isZeroSize) {
      const hasVisibleDescendant = Array.from(node.querySelectorAll("*")).some(el => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          parseFloat(s.opacity) > 0 &&
          s.display !== "none" &&
          s.visibility !== "hidden"
        );
      });
      if (hasVisibleDescendant) return false;
      return true;
    }

    return false;
  }

  function buildDomTree(node: Node, parentIframe: HTMLIFrameElement | null = null, isParentHighlighted: boolean = false): string | null {
    if (debugMode) PERF_METRICS!.nodeMetrics.totalNodes++;

    if (walkTruncated) return null;
    if (++walkedNodes % DEADLINE_CHECK_EVERY === 0 && performance.now() > walkDeadline) {
      walkTruncated = true;
      return null;
    }

    if (!node || (node as Element).id === HIGHLIGHT_CONTAINER_ID) {
      if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
      return null;
    }

    if (node.nodeType === Node.ELEMENT_NODE && node !== document.body) {
      try {
        if (isNodeEffectivelyHidden(node as Element)) {
          if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
          return null;
        }
      } catch {
        if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
        return null;
      }
    }

    let nodeWasHighlighted = false;

    if (node === document.body) {
      const nodeData: { tagName: string; attributes: Record<string, string>; xpath: string; children: string[]; isVisible?: boolean; isTopElement?: boolean; isInteractive?: boolean; } = {
        tagName: 'body',
        attributes: {},
        xpath: '/body',
        children: [],
      };

      nodeData.isVisible = isElementVisible(node as HTMLElement);
      nodeData.isTopElement = nodeData.isVisible ? isTopElement(node as Element) : false;
      nodeData.isInteractive = false; 
      nodeWasHighlighted = false;     

      for (const child of (node as Element).childNodes) {
        const domElement = buildDomTree(child, parentIframe, false);
        if (domElement) nodeData.children.push(domElement);
      }

      const id = `${ID.current++}`;
      DOM_HASH_MAP[id] = nodeData;
      if (debugMode) PERF_METRICS!.nodeMetrics.processedNodes++;
      return id;
    }

    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.TEXT_NODE) {
      if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
      return null;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const textContent = (node.textContent || '').trim();
      if (!textContent) {
        if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
        return null;
      }

      const parentElement = node.parentElement;
      if (!parentElement || parentElement.tagName.toLowerCase() === 'script') {
        if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
        return null;
      }

      const id = `${ID.current++}`;
      DOM_HASH_MAP[id] = {
        type: "TEXT_NODE",
        text: textContent,
        isVisible: isTextNodeVisible(node as unknown as Text),
      };
      if (debugMode) PERF_METRICS!.nodeMetrics.processedNodes++;
      return id;
    }

    if (node.nodeType === Node.ELEMENT_NODE && !isElementAccepted(node as Element)) {
      if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
      return null;
    }

    if (viewportExpansion !== -1) {
      const isModalRelated = 
        (node as Element).classList?.contains('ant-modal-root') ||
        (node as Element).classList?.contains('ant-modal-wrap') ||
        (node as Element).classList?.contains('ant-modal') ||
        (node as Element).getAttribute('role') === 'dialog' ||
        (node as Element).getAttribute('role') === 'alertdialog' ||
        ((node as Element).querySelector && (node as Element).querySelector('.ant-modal, .ant-modal-wrap, [role="dialog"]'));
      
      if (!isModalRelated) {
        const rect = getCachedBoundingRect(node as Element);
        if (!rect) return null;

        const isInViewport = !(
          rect.bottom < -viewportExpansion ||
          rect.top > window.innerHeight + viewportExpansion ||
          rect.right < -viewportExpansion ||
          rect.left > window.innerWidth + viewportExpansion
        );

        if (!isInViewport) return null;
      }
    }

    const nodeData: NodeData & { children: string[]; attributes: Record<string, string> } = {
      tagName: (node as Element).tagName.toLowerCase(),
      attributes: {},
      xpath: getXPathTree(node as Element, true),
      children: [],
    };

    const attributeNames = (node as Element).getAttributeNames?.() || [];
    for (const name of attributeNames) {
      nodeData.attributes[name] = ((node as Element).getAttribute(name) || "").trim();
    }
    recordLiveFormState(node as Element, nodeData.attributes);

    if (node.nodeType === Node.ELEMENT_NODE && node !== document.body) {

      nodeData.isVisible = isElementVisible(node as HTMLElement);
      
      if (nodeData.isVisible) {
        nodeData.isTopElement = isTopElement(node as Element);
        
        if (nodeData.isTopElement) {
          nodeData.isInteractive = isInteractiveElement(node as HTMLElement);
          
          if (nodeData.isInteractive) {
            debugLog('log', '[buildDomTree] Interactive element:', (node as Element).tagName, (node as Element).getAttribute("aria-label") || "", (node as Element).className);
            
            nodeWasHighlighted = handleHighlighting(nodeData, node as HTMLElement, parentIframe, isParentHighlighted);

            const rect = getCachedBoundingRect(node as Element);
            if (rect) {
              nodeData.viewportCoordinates = {
                x: rect.left,
                y: rect.top,
                width: rect.width,
                height: rect.height
              };

              const scroll = getEffectiveScroll(node as Element);
              nodeData.pageCoordinates = {
                x: rect.left + scroll.scrollX,
                y: rect.top + scroll.scrollY,
                width: rect.width,
                height: rect.height
              };
            }
          }
        }
      }

      if (!nodeData.isInteractive) {
        nodeData.isReference = isReferenceElement(node as Element);
        
        if (nodeData.isReference && !isUnderModalOrOverlay(node as Element)) {
          debugLog('log', '[buildDomTree] Reference element:', (node as Element).tagName, node.textContent?.trim().substring(0, 30) || "", (node as Element).className);
          
          nodeData.highlightIndex = highlightIndex++;
          
          if (doHighlightElements) {
            highlightElement(node as Element, nodeData.highlightIndex!, parentIframe, true);
          }
          
          const rect = getCachedBoundingRect(node as Element);
          if (rect) {
            nodeData.viewportCoordinates = {
              x: rect.left,
              y: rect.top,
              width: rect.width,
              height: rect.height
            };

            const scroll = getEffectiveScroll(node as Element);
            nodeData.pageCoordinates = {
              x: rect.left + scroll.scrollX,
              y: rect.top + scroll.scrollY,
              width: rect.width,
              height: rect.height
            };
          }
        }
      }
    }

    if ((node as Element).tagName) {
      const tagName = (node as Element).tagName.toLowerCase();

      if (tagName === "iframe") {
        try {
          const iframeDoc = (node as HTMLIFrameElement).contentDocument || (node as HTMLIFrameElement).contentWindow?.document;
          if (iframeDoc) {
            for (const child of iframeDoc.childNodes) {
              const domElement = buildDomTree(child, node as HTMLIFrameElement);
              if (domElement) nodeData.children.push(domElement);
            }
          }
        } catch (e) {
          debugLog('warn', 'Unable to access iframe:', e);
        }
      }
      
      else if (
        (node as HTMLElement).isContentEditable ||
        (node as Element).getAttribute("contenteditable") === "true" ||
        (node as Element).id === "tinymce" ||
        (node as Element).classList.contains("mce-content-body") ||
        (tagName === "body" && (node as Element).getAttribute("data-id")?.startsWith("mce_"))
      ) {
        
        for (const child of node.childNodes) {
          const domElement = buildDomTree(child, parentIframe, nodeWasHighlighted || isParentHighlighted);
          if (domElement) nodeData.children.push(domElement);
        }
      }
      else {
        
        if ((node as Element).shadowRoot) {
          nodeData.shadowRoot = true;
          for (const child of ((node as Element).shadowRoot)!.childNodes) {
            const domElement = buildDomTree(child, parentIframe, nodeWasHighlighted || isParentHighlighted);
            if (domElement) nodeData.children.push(domElement);
          }
        }
        
        for (const child of node.childNodes) {
          const domElement = buildDomTree(child, parentIframe, nodeWasHighlighted || isParentHighlighted);
          if (domElement) nodeData.children.push(domElement);
        }
      }
    }

    if (nodeData.tagName === 'a' && nodeData.children.length === 0 && !nodeData.attributes.href) {
      if (debugMode) PERF_METRICS!.nodeMetrics.skippedNodes++;
      return null;
    }

    const id = `${ID.current++}`;
    DOM_HASH_MAP[id] = nodeData;
    if (debugMode) PERF_METRICS!.nodeMetrics.processedNodes++;
    return id;
  }

  highlightElement = measureTime(highlightElement);
  isInteractiveElement = measureTime(isInteractiveElement);
  isElementVisible = measureTime(isElementVisible);
  isTopElement = measureTime(isTopElement);
  isInExpandedViewport = measureTime(isInExpandedViewport);
  isTextNodeVisible = measureTime(isTextNodeVisible);
  getEffectiveScroll = measureTime(getEffectiveScroll);

  const rootId = buildDomTree(document.body, null, false);

  DOM_CACHE.clearCache();

  if (debugMode && PERF_METRICS) {
    
    Object.keys(PERF_METRICS!.timings).forEach(key => {
      PERF_METRICS!.timings[key] = PERF_METRICS!.timings[key] / 1000;
    });

    Object.keys(PERF_METRICS!.buildDomTreeBreakdown).forEach(key => {
      if (typeof PERF_METRICS!.buildDomTreeBreakdown[key] === 'number') {
        PERF_METRICS!.buildDomTreeBreakdown[key] = PERF_METRICS!.buildDomTreeBreakdown[key] / 1000;
      }
    });

    if (PERF_METRICS!.buildDomTreeBreakdown.buildDomTreeCalls > 0) {
      PERF_METRICS!.buildDomTreeBreakdown.averageTimePerNode =
        PERF_METRICS!.buildDomTreeBreakdown.totalTime / PERF_METRICS!.buildDomTreeBreakdown.buildDomTreeCalls;
    }

    PERF_METRICS!.buildDomTreeBreakdown.timeInChildCalls =
      PERF_METRICS!.buildDomTreeBreakdown.totalTime - PERF_METRICS!.buildDomTreeBreakdown.totalSelfTime;

    Object.keys(PERF_METRICS!.buildDomTreeBreakdown.domOperations).forEach(op => {
      const time = PERF_METRICS!.buildDomTreeBreakdown.domOperations[op];
      const count = PERF_METRICS!.buildDomTreeBreakdown.domOperationCounts[op];
      if (count > 0) {
        PERF_METRICS!.buildDomTreeBreakdown.domOperations[`${op}Average`] = time / count;
      }
    });

    const boundingRectTotal = PERF_METRICS!.cacheMetrics.boundingRectCacheHits + PERF_METRICS!.cacheMetrics.boundingRectCacheMisses;
    const computedStyleTotal = PERF_METRICS!.cacheMetrics.computedStyleCacheHits + PERF_METRICS!.cacheMetrics.computedStyleCacheMisses;

    if (boundingRectTotal > 0) {
      PERF_METRICS!.cacheMetrics.boundingRectHitRate = PERF_METRICS!.cacheMetrics.boundingRectCacheHits / boundingRectTotal;
    }

    if (computedStyleTotal > 0) {
      PERF_METRICS!.cacheMetrics.computedStyleHitRate = PERF_METRICS!.cacheMetrics.computedStyleCacheHits / computedStyleTotal;
    }

    if ((boundingRectTotal + computedStyleTotal) > 0) {
      PERF_METRICS!.cacheMetrics.overallHitRate =
        (PERF_METRICS!.cacheMetrics.boundingRectCacheHits + PERF_METRICS!.cacheMetrics.computedStyleCacheHits) /
        (boundingRectTotal + computedStyleTotal);
    }
  }

  function tryToReconnectElement(elementInfo: ElementInfo, index: number): Element | null {
    try {
      
      if (elementInfo.id) {
        const el = document.getElementById(elementInfo.id);
        if (el && el.isConnected) {
          return el;
        }
      }

      if (elementInfo.href && elementInfo.tagName === 'a') {
        const links = document.querySelectorAll(`a[href="${elementInfo.href}"]`);
        for (const link of links) {
          if (link.isConnected && link.textContent?.trim().substring(0, 50) === elementInfo.textContent) {
            return link;
          }
        }
      }

      if (elementInfo.className) {
        const elements = document.querySelectorAll(`${elementInfo.tagName}.${elementInfo.className.split(' ')[0]}`);
        for (const el of elements) {
          if (el.isConnected && el.textContent?.trim().substring(0, 50) === elementInfo.textContent) {
            return el;
          }
        }
      }

      if (elementInfo.textContent) {
        const sidebarElements = document.querySelectorAll('nav a, [class*="sidebar"] a');
        for (const el of sidebarElements) {
          if (el.isConnected &&
              el.tagName.toLowerCase() === elementInfo.tagName &&
              el.textContent?.trim().substring(0, 50) === elementInfo.textContent) {
            return el;
          }
        }
      }

      return null;
    } catch (e) {
      debugLog('error', `[Reconnect] Error trying to reconnect element ${index}:`, e);
      return null;
    }
  }

  // Draws the numbered boxes the failure screenshots show. Two rules keep this linear:
  //  1. Only boxes that intersect the viewport are drawn. The screenshots are viewport-only
  //     (fullPage: false), so an off-screen box is never seen; drawing all of them cost ~16k nodes
  //     on a 12k-element page.
  //  2. Phase 1 only READS layout and phase 2 only WRITES, into a detached fragment appended once.
  //     The old loop appended a box and then read the next element's rect, which forced a full
  //     layout per element: O(n^2), 65 s on a 12k-element page and minutes beyond.
  // Badge collisions use a 16 px grid instead of scanning every badge already placed (also O(n^2)).
  function renderAllHighlights(): number {
    try {
      document.getElementById("playwright-highlight-container")?.remove();

      const ELEMENT_COLORS: Record<string, string> = {
        button:   '#D70000',
        input:    '#5182FF',
        select:   '#FF8800',
        a:        '#00A51E',
        textarea: '#00CCFF',
        reference: '#FFD700',
        default:  '#D600D6',
      };
      const BADGE_SIZE = 16;
      const MARGIN = 2;
      const scrollX = window.pageXOffset;
      const scrollY = window.pageYOffset;
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      const docWidth = document.documentElement.scrollWidth;
      const docHeight = document.documentElement.scrollHeight;

      // ---- phase 1: reads only ----
      const boxes: Array<{ index: number; left: number; top: number; width: number; height: number; color: string }> = [];
      let reconnectedCount = 0;
      for (const item of window._highlightQueue) {
        let { element } = item;
        const { index, parentIframe, elementInfo } = item;
        if (!element) continue;

        if (!element.isConnected) {
          const reconnected = tryToReconnectElement(elementInfo, index);
          if (!reconnected) continue;
          element = reconnected;
          item.element = reconnected;
          reconnectedCount++;
        }

        let rect: DOMRect;
        try {
          rect = element.getBoundingClientRect();
        } catch {
          continue;
        }
        if (!rect) continue;

        let offsetX = 0;
        let offsetY = 0;
        if (parentIframe) {
          try {
            if (!parentIframe.isConnected) continue;
            const iframeRect = parentIframe.getBoundingClientRect();
            offsetX = iframeRect.left;
            offsetY = iframeRect.top;
          } catch {
            continue;
          }
        }

        const viewLeft = rect.left + offsetX;
        const viewTop = rect.top + offsetY;
        if (viewLeft + rect.width < 0 || viewTop + rect.height < 0 || viewLeft > viewportW || viewTop > viewportH) continue;

        try {
          const style = window.getComputedStyle(element);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
        } catch {
          continue;
        }

        const tag = (elementInfo?.tagName || '').toLowerCase();
        const color = elementInfo?.isReference ? ELEMENT_COLORS.reference : (ELEMENT_COLORS[tag] || ELEMENT_COLORS.default);
        boxes.push({ index, left: viewLeft + scrollX, top: viewTop + scrollY, width: rect.width, height: rect.height, color });
      }

      // ---- phase 2: writes only ----
      const container = document.createElement("div");
      container.id = "playwright-highlight-container";
      container.style.position = "absolute";
      container.style.pointerEvents = "none";
      container.style.top = "0";
      container.style.left = "0";
      container.style.zIndex = "2147483647";
      container.style.overflow = "visible";
      container.style.width = `${docWidth}px`;
      container.style.height = `${docHeight}px`;

      const fragment = document.createDocumentFragment();

      // Overlays first, then labels, so every label is drawn above every overlay.
      for (const box of boxes) {
        const overlay = document.createElement("div");
        overlay.style.position = "absolute";
        overlay.style.left = `${box.left}px`;
        overlay.style.top = `${box.top}px`;
        overlay.style.width = `${box.width}px`;
        overlay.style.height = `${box.height}px`;
        overlay.style.border = `2px solid ${box.color}`;
        overlay.style.backgroundColor = box.color + "1A";
        overlay.style.pointerEvents = "none";
        overlay.style.boxSizing = "border-box";
        fragment.appendChild(overlay);
      }

      window._badgePositions = [];
      const grid = new Map<string, BadgePosition[]>();
      const cellKey = (cx: number, cy: number) => `${cx}:${cy}`;
      const collides = (c: BadgePosition) => {
        const cx = Math.floor(c.x / BADGE_SIZE);
        const cy = Math.floor(c.y / BADGE_SIZE);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const cell = grid.get(cellKey(cx + dx, cy + dy));
            if (!cell) continue;
            for (const p of cell) {
              if (c.x < p.x + BADGE_SIZE && c.x + BADGE_SIZE > p.x && c.y < p.y + BADGE_SIZE && c.y + BADGE_SIZE > p.y) return true;
            }
          }
        }
        return false;
      };

      for (const box of boxes) {
        const candidates = [
          { x: box.left, y: box.top - BADGE_SIZE - MARGIN },
          { x: box.left + box.width - BADGE_SIZE, y: box.top - BADGE_SIZE - MARGIN },
          { x: box.left, y: box.top + box.height + MARGIN },
          { x: box.left + box.width - BADGE_SIZE, y: box.top + box.height + MARGIN },
          { x: box.left + MARGIN, y: box.top + MARGIN },
          { x: box.left + box.width - BADGE_SIZE - MARGIN, y: box.top + MARGIN },
        ];

        let best = candidates.find(c => !collides(c));
        if (!best) {
          best = { x: box.left + box.width / 2 - BADGE_SIZE / 2, y: box.top - BADGE_SIZE - MARGIN };
        }

        if (best.y < scrollY) best.y = box.top + 2;
        if (best.x < scrollX) best.x = box.left + 2;
        if (best.x + BADGE_SIZE > docWidth) best.x = docWidth - BADGE_SIZE - 2;
        if (best.y + BADGE_SIZE > docHeight) best.y = docHeight - BADGE_SIZE - 2;

        window._badgePositions.push(best);
        const key = cellKey(Math.floor(best.x / BADGE_SIZE), Math.floor(best.y / BADGE_SIZE));
        const cell = grid.get(key);
        if (cell) cell.push(best);
        else grid.set(key, [best]);

        const label = document.createElement("div");
        label.className = "playwright-highlight-label";
        label.style.position = "absolute";
        label.style.left = `${best.x}px`;
        label.style.top = `${best.y}px`;
        label.style.width = `${BADGE_SIZE}px`;
        label.style.height = `${BADGE_SIZE}px`;
        label.style.background = box.color;
        label.style.color = "white";
        label.style.border = `1px solid ${box.color}`;
        label.style.boxShadow = "0 0 3px black";
        label.style.borderRadius = "50%";
        label.style.display = "flex";
        label.style.alignItems = "center";
        label.style.justifyContent = "center";
        label.style.fontSize = "11px";
        label.style.fontWeight = "bold";
        label.textContent = String(box.index);
        fragment.appendChild(label);
      }

      container.appendChild(fragment);
      document.body.appendChild(container);

      debugLog('log', `[Highlights] Rendered ${boxes.length} boxes in the viewport (${reconnectedCount} reconnected)`);
      return boxes.length;
    } catch (error) {
      debugLog('error', '[Highlights] Error in renderAllHighlights:', error);
      return 0;
    }
  }

  function recalcAndRender(): void {
    if (!window._highlightQueue?.length) return;

    if (DOM_CACHE && DOM_CACHE.clearCache) {
      DOM_CACHE.clearCache();
    }

    renderAllHighlights();
  }

  const walkMs = performance.now() - walkStart;

  const onScroll = () => {
    if (!window._highlightScrollFrame) {
      window._highlightScrollFrame = requestAnimationFrame(() => {
        recalcAndRender();
        window._highlightScrollFrame = null;
      });
    }
  };
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", recalcAndRender);
  window._amikooHighlightListeners = { scroll: onScroll, resize: recalcAndRender };

  const renderStart = performance.now();
  const renderedBoxes = doHighlightElements ? renderAllHighlights() : 0;
  const renderMs = performance.now() - renderStart;

  const result: BuildDomTreeResult = {
    rootId: rootId!,
    map: DOM_HASH_MAP,
    truncated: walkTruncated,
    walkedNodes,
    renderedBoxes,
    walkMs,
    renderMs,
  };
  if (debugMode) result.perfMetrics = PERF_METRICS;
  return result;
};

window.buildDomTreeMain = buildDomTreeMain;
window.amikooCleanupHighlights = amikooCleanupHighlights;

export {};
