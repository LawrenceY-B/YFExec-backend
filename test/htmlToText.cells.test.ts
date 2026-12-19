import assert from "node:assert/strict";
import { test } from "node:test";
import { htmlToText } from "../src/utils/htmlToText.util";

test("table cells on one row are separated by a space", () => {
  const text = htmlToText("<table><tr><td>Momo number</td><td>024 866 8011</td></tr></table>");
  assert.equal(text, "Momo number 024 866 8011\n");
});
