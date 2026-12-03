/**
 * Plain-text copy of an HTML email. Mail with only an HTML part looks like spam to Gmail and others,
 * so every email carries this as its text alternative.
 */
export const htmlToText = (html: string): string => {
  let s = html
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    // The hidden inbox-preview block: its text is already in the body.
    .replace(/<div[^>]*display:\s*none[\s\S]*?<\/div>/gi, "")
    // Links become "label: url", or just the url when the label is the url.
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, href: string, label: string) => {
      const text = decode(label.replace(/<[^>]+>/g, "")).replace(/[→↗]/gu, "").replace(/\s+/g, " ").trim();
      const url = decode(href);
      return !text || text === url ? url : `${text}: ${url}`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|tr|table|li)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = decode(s)
    .replace(/[͏​-‍﻿]/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/[→↗]/g, "")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  return s.trim() + "\n";
};

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&copy;/g, "©")
    .replace(/&zwnj;/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
