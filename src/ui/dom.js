// ============================================================
// 畫面小工具：所有內容一律用 textContent／文字節點放進畫面，不用 innerHTML
// ============================================================

/**
 * 建立元素。attrs.text → textContent；class、data-*、aria-*、role 等用 setAttribute。
 * children 可以是字串（轉成文字節點）、Node、陣列、null/false（略過）。
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style') for (const [p, val] of Object.entries(v)) node.style.setProperty(p, val);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'open' || k === 'hidden' || k === 'disabled') node[k] = Boolean(v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** 清空後放入新內容 */
export function fill(node, ...children) {
  node.replaceChildren();
  return append(node, children);
}

export const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
