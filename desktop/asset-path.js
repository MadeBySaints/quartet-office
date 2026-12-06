"use strict";

/* Resolve a URL pathname to a file inside the app root and answer it.

   The check is deliberately not `full.indexOf(ROOT) === 0`: a sibling folder
   such as `Quartet Office-evil` shares that prefix. Containment is decided on
   the path relative to the root, and dot segments are refused before
   `path.normalize` has a chance to clamp them into the root (which would turn
   a traversal attempt into a confusing 404). The raw URL is checked too, so a
   traversal is a 403 even when the request never reaches the filesystem. */

const path = require("node:path");
const fs = require("node:fs");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

function resolveAsset(root, pathname){
  let rel;
  try {
    rel = decodeURIComponent(String(pathname || "/"));
  } catch(e){
    return null;
  }
  if(rel === "/" || rel === "") rel = "/index.html";

  /* `..` anywhere in the decoded path is a traversal attempt, encoded or not.
     path.normalize would silently drop a leading `..` on Windows. */
  if(rel.split(/[\\/]+/).indexOf("..") !== -1) return null;

  const full = path.join(root, path.normalize(rel));
  const relative = path.relative(root, full);
  if(relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return full;
}

async function serveAsset(root, rawUrl){
  const raw = String(rawUrl || "");
  if(/(^|[\\/])\.\.([\\/]|$)/.test(raw) || /%2e%2e/i.test(raw)){
    return { status: 403, body: "Forbidden" };
  }

  let url;
  try {
    url = new URL(raw);
  } catch(e){
    return { status: 400, body: "Bad request" };
  }

  const full = resolveAsset(root, url.pathname || "/");
  if(!full) return { status: 403, body: "Forbidden" };

  try {
    const body = await fs.promises.readFile(full);
    return {
      status: 200,
      body: body,
      type: MIME[path.extname(full).toLowerCase()] || "application/octet-stream"
    };
  } catch(e){
    return { status: 404, body: "Not found: " + url.pathname };
  }
}

module.exports = { resolveAsset, serveAsset, MIME };
