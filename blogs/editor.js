// Blog editor + publisher for a1a.ca.
//
// Firebase Auth is used ONLY to detect the admin (same account as the comment
// wall) — content never touches Firebase. Publishing commits files straight to
// the gcscope/a1a repo through the GitHub Contents API using a fine-grained PAT
// the admin pastes in once (stored in this browser's localStorage).
//
// NOTE: hiding the editor behind the UID check is cosmetic — anyone can open
// this page from view-source. The real security boundary is GitHub itself:
// nothing can be published without the PAT, which only exists in the owner's
// browser.

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, setPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { firebaseConfig, ADMIN_UID } from "../firebase-config.js";

const REPO = "gcscope/a1a";
const API = "https://api.github.com";
const PAT_KEY = "a1a_gh_pat";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
await setPersistence(auth, browserLocalPersistence);

const statusEl = document.getElementById("editor-status");
const wrapEl = document.getElementById("editor-wrap");
const titleEl = document.getElementById("editor-title");
const bodyEl = document.getElementById("editor-body");
const logEl = document.getElementById("publish-log");
const publishBtn = document.getElementById("ed-publish");

// ---------- admin gate ----------

let gateResolved = false;
onAuthStateChanged(auth, (user) => {
  if (gateResolved) return;
  gateResolved = true;
  if (user && user.uid === ADMIN_UID) {
    statusEl.style.display = "none";
    wrapEl.style.display = "block";
  } else {
    location.href = "../blog.html";
  }
});

// ---------- toolbar ----------
// execCommand is deprecated but still supported everywhere and is by far the
// least code for a no-build vanilla site. If it ever breaks, this file is the
// only thing to replace.

document.querySelectorAll("#editor-toolbar .ed-btn[data-block]").forEach((b) => {
  b.addEventListener("click", () => {
    bodyEl.focus();
    document.execCommand("formatBlock", false, b.dataset.block);
  });
});

document.querySelectorAll("#editor-toolbar .ed-btn[data-cmd]").forEach((b) => {
  b.addEventListener("click", () => {
    bodyEl.focus();
    document.execCommand(b.dataset.cmd, false, null);
  });
});

// Font size: execCommand('fontSize') only speaks the legacy 1-7 scale and emits
// <font> tags. Mark the selection with size 7, then swap each <font size="7">
// for a span with the real pt size so output matches the site's inline-style
// convention (e.g. blog7's font-size: 10pt).
const fontSel = document.getElementById("editor-fontsize");
fontSel.addEventListener("change", () => {
  const pt = fontSel.value;
  fontSel.value = "";
  if (!pt) return;
  bodyEl.focus();
  document.execCommand("fontSize", false, "7");
  bodyEl.querySelectorAll('font[size="7"]').forEach((f) => {
    if (pt === "reset") {
      // "normal" = the site default (.stuff sets no size, so 12pt/16px):
      // unwrap entirely instead of adding a span, matching existing posts.
      f.replaceWith(...f.childNodes);
    } else {
      const span = document.createElement("span");
      span.style.fontSize = pt + "pt";
      while (f.firstChild) span.appendChild(f.firstChild);
      f.replaceWith(span);
    }
  });
  // drop any size spans left empty by the restructuring above
  bodyEl.querySelectorAll("span[style*='font-size']").forEach((s) => {
    if (!s.textContent.trim() && !s.querySelector("img, iframe")) s.remove();
  });
});

// ---------- images ----------
// Inserted as a live data-URL preview; the actual file is committed to
// images/ at publish time, once the post number (and thus filename) is known.

const pendingImages = []; // { id, ext, mimeType, base64 (no data: prefix), alt }
const imageBtn = document.getElementById("ed-image");
const imageInput = document.getElementById("ed-image-file");

imageBtn.addEventListener("click", () => imageInput.click());

imageInput.addEventListener("change", () => {
  const file = imageInput.files[0];
  imageInput.value = "";
  if (!file) return;
  const alt = window.prompt("Image description (alt text):", "") || "";
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = reader.result;
    const id = "img" + Date.now();
    const ext = (file.name.match(/\.(\w+)$/) || [, "png"])[1].toLowerCase();
    pendingImages.push({
      id, ext,
      mimeType: file.type,
      base64: dataUrl.split(",", 2)[1],
      alt
    });
    bodyEl.focus();
    document.execCommand(
      "insertHTML", false,
      `<img data-upload-id="${id}" src="${dataUrl}" alt="${escapeHtml(alt)}">`
    );
  };
  reader.readAsDataURL(file);
});

// ---------- links ----------
// Select text + click "link" to link it. With nothing selected, asks for the
// text too. With the caret in an existing link, edits it (blank URL removes
// it). Output is a plain <a href>, like the hand-written posts.

const linkBtn = document.getElementById("ed-link");

// http(s), mailto, #anchors and relative paths; never javascript:/data:
function safeHref(s) {
  s = s.trim();
  if (!s) return null;
  if (/^(https?:|mailto:)/i.test(s) || /^[#./]/.test(s)) return s;
  if (/^[a-z][\w+.-]*:/i.test(s)) return null; // other schemes
  if (!/\.html?($|[?#])/i.test(s) && /^[^\s/]+\.[a-z]{2,}(\/|$|\?|#)/i.test(s)) return "https://" + s; // "example.com/x"
  return s; // bare relative path like blog3.html
}

linkBtn.addEventListener("click", () => {
  const sel = window.getSelection();
  if (!sel.rangeCount || !bodyEl.contains(sel.anchorNode)) {
    logEl.textContent = "Click into the post (or select some text) first, then press link.\n";
    return;
  }
  const range = sel.getRangeAt(0).cloneRange();
  const node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
  const existing = node.closest("a");

  const input = window.prompt(
    existing ? "Link URL (leave blank to remove the link):" : "Link URL:",
    existing ? existing.getAttribute("href") : "https://"
  );
  if (input === null) return;

  if (existing) {
    if (!input.trim() || input.trim() === "https://") {
      existing.replaceWith(...existing.childNodes);
    } else {
      const href = safeHref(input);
      if (!href) { logEl.textContent = "That link type isn't allowed.\n"; return; }
      existing.setAttribute("href", href);
    }
    return;
  }

  const href = safeHref(input === "https://" ? "" : input);
  if (!href) {
    if (input.trim() && input.trim() !== "https://") logEl.textContent = "That link type isn't allowed.\n";
    return;
  }

  bodyEl.focus();
  sel.removeAllRanges();
  sel.addRange(range);
  if (range.collapsed) {
    const text = window.prompt("Link text:", input.trim()) || href;
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("insertHTML", false, `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`);
  } else {
    document.execCommand("createLink", false, href);
  }
  logEl.textContent = "";
});

// ---------- embeds ----------
// Accepts either a plain link (YouTube, Vimeo, Spotify, SoundCloud, or any
// https page that allows framing) or pasted embed code. Pasted code is
// reduced to a single <iframe> with an allowlist of attributes: embeds that
// rely on <script> (Twitter/X, Instagram, TikTok) can't work here, because
// scripts are stripped at publish time anyway.

const embedBtn = document.getElementById("ed-embed");
const IFRAME_ATTRS = ["src", "width", "height", "title", "allow", "allowfullscreen", "referrerpolicy", "loading", "frameborder"];
const VIDEO_STYLE = "width: 100%; max-width: 560px; aspect-ratio: 16 / 9; height: auto; border: solid 2px black;";

function httpsUrl(s) {
  try {
    const u = new URL(s.trim());
    return u.protocol === "https:" ? u : null;
  } catch { return null; }
}

// Returns { src, style, allow, title } or null.
function embedFromUrl(u) {
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");

  // YouTube: watch?v=, youtu.be/, shorts/, embed/, live/
  let yt = null;
  if (host === "youtu.be") yt = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    yt = u.searchParams.get("v") ||
      (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1];
  }
  if (yt && /^[\w-]{6,}$/.test(yt)) {
    const t = u.searchParams.get("t") || u.searchParams.get("start");
    // "90", "90s" or "1h2m3s"
    const hms = (t || "").match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/) || [];
    const secs = (+hms[1] || 0) * 3600 + (+hms[2] || 0) * 60 + (+hms[3] || 0);
    return {
      src: `https://www.youtube-nocookie.com/embed/${yt}${secs ? `?start=${secs}` : ""}`,
      style: VIDEO_STYLE,
      allow: "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
      title: "YouTube video"
    };
  }

  if (host === "vimeo.com") {
    const id = (u.pathname.match(/^\/(\d+)/) || [])[1];
    if (id) return {
      src: `https://player.vimeo.com/video/${id}`,
      style: VIDEO_STYLE,
      allow: "fullscreen; picture-in-picture",
      title: "Vimeo video"
    };
  }

  if (host === "open.spotify.com") {
    const m = u.pathname.match(/^\/(?:intl-[\w-]+\/)?(?:embed\/)?(track|album|playlist|episode|show|artist)\/(\w+)/);
    if (m) return {
      src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`,
      style: `width: 100%; max-width: 560px; height: ${m[1] === "track" || m[1] === "episode" ? 152 : 352}px; border: none; border-radius: 12px;`,
      allow: "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture",
      title: "Spotify"
    };
  }

  if (host === "soundcloud.com") {
    return {
      src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(u.origin + u.pathname)}&color=%23ffaa00`,
      style: "width: 100%; max-width: 560px; height: 166px; border: none;",
      allow: "autoplay",
      title: "SoundCloud"
    };
  }

  // anything else: generic frame (only works if the site allows being framed)
  return {
    src: u.href,
    style: "width: 100%; max-width: 560px; height: 400px; border: solid 2px black;",
    allow: "",
    title: "Embedded page"
  };
}

// Pasted <iframe ...> code -> a clean iframe element, or null.
function iframeFromCode(code) {
  const doc = new DOMParser().parseFromString(code, "text/html");
  const src = doc.querySelector("iframe");
  if (!src || !httpsUrl(src.getAttribute("src") || "")) return null;
  const f = document.createElement("iframe");
  IFRAME_ATTRS.forEach((a) => {
    if (src.hasAttribute(a)) f.setAttribute(a, src.getAttribute(a));
  });
  // keep the provider's size, but never wider than the post column. Sizes can
  // be attributes (width="560") or inline CSS (Bandcamp: style="height: 120px")
  const css = src.getAttribute("style") || "";
  const px = (attr, prop) => {
    const a = src.getAttribute(attr) || "";
    if (/^\d+(px)?$/.test(a)) return parseInt(a, 10);
    const m = css.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(\\d+)px`, "i"));
    return m ? parseInt(m[1], 10) : null;
  };
  let w = px("width", "width");
  let h = px("height", "height");
  // Bandcamp player sizes, in case the code came without a height
  const bc = (src.getAttribute("src") || "").match(/bandcamp\.com\/EmbeddedPlayer\/(.*)/);
  if (bc && !h) {
    const opt = bc[1];
    h = /size=small/.test(opt) ? 42 : /artwork=(small|none)/.test(opt) && /tracklist=false/.test(opt) ? 120 : null;
  }
  if (bc && !w) w = 700;
  f.removeAttribute("width");
  f.removeAttribute("height");
  f.setAttribute("style",
    `width: 100%; max-width: ${w ? w + "px" : "560px"}; ` +
    (h ? `height: ${h}px;` : "aspect-ratio: 16 / 9; height: auto;") +
    " border: none;");
  return f;
}

function buildEmbed(input) {
  let iframe;
  if (/<iframe/i.test(input)) {
    iframe = iframeFromCode(input);
  } else {
    const u = httpsUrl(input);
    const info = u && embedFromUrl(u);
    if (info) {
      iframe = document.createElement("iframe");
      iframe.src = info.src;
      iframe.setAttribute("style", info.style);
      if (info.allow) iframe.setAttribute("allow", info.allow);
      iframe.setAttribute("title", info.title);
      iframe.setAttribute("allowfullscreen", "");
    }
  }
  if (!iframe) return null;
  iframe.setAttribute("loading", "lazy");
  iframe.removeAttribute("frameborder");
  const wrap = document.createElement("div");
  wrap.className = "embed";
  wrap.setAttribute("style", "margin: 10px 0;");
  wrap.setAttribute("contenteditable", "false"); // removed at publish
  wrap.appendChild(iframe);
  return wrap;
}

embedBtn.addEventListener("click", () => {
  // remember the caret: prompt() can drop the editor's selection
  const sel = window.getSelection();
  const range = sel.rangeCount && bodyEl.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;

  const input = window.prompt(
    "Paste a link (YouTube, Vimeo, Spotify, SoundCloud, or any https page) or <iframe> embed code:",
    ""
  );
  if (!input || !input.trim()) return;

  const embed = buildEmbed(input.trim());
  if (!embed) {
    logEl.textContent = "Couldn't make an embed from that. Use an https link, or embed code containing an <iframe> " +
      "(script-based embeds like Twitter/X or Instagram aren't supported).\n";
    return;
  }

  bodyEl.focus();
  if (range) { sel.removeAllRanges(); sel.addRange(range); }
  // trailing empty paragraph so there's somewhere to keep typing
  document.execCommand("insertHTML", false, embed.outerHTML + "<p><br></p>");
  markEmbeds();
  logEl.textContent = "";
});

// ---------- drafts ----------
// Saved to this browser's localStorage, NOT the repo — the repo is public and
// served live on a1a.ca, so drafts there wouldn't be private.

const DRAFTS_KEY = "a1a_blog_drafts";
const draftBar = document.getElementById("draft-bar");
const draftList = document.getElementById("draft-list");

function readDrafts() {
  try { return JSON.parse(localStorage.getItem(DRAFTS_KEY)) || {}; }
  catch { return {}; }
}

function writeDrafts(drafts) {
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
}

function refreshDraftBar() {
  const drafts = readDrafts();
  const names = Object.keys(drafts).sort((a, b) => drafts[b].savedAt - drafts[a].savedAt);
  draftList.innerHTML = "";
  names.forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = `${name} (${new Date(drafts[name].savedAt).toLocaleDateString()})`;
    draftList.appendChild(opt);
  });
  draftBar.style.display = names.length ? "flex" : "none";
}

document.getElementById("ed-savedraft").addEventListener("click", () => {
  const name = titleEl.value.trim() || window.prompt("Name this draft:", "untitled");
  if (!name) return;
  const drafts = readDrafts();
  drafts[name] = {
    title: titleEl.value,
    html: bodyEl.innerHTML,
    images: pendingImages,
    editing: editing ? editing.n : null,
    savedAt: Date.now()
  };
  try {
    writeDrafts(drafts);
    logEl.textContent = `Draft "${name}" saved.\n`;
    refreshDraftBar();
  } catch (e) {
    // images are stored as base64 inside the draft, so big ones can blow
    // localStorage's ~5MB quota
    logEl.textContent = `Couldn't save draft (probably too many/large images for browser storage): ${e.message}\n`;
  }
});

document.getElementById("draft-load").addEventListener("click", () => {
  const entry = readDrafts()[draftList.value];
  if (!entry) return;
  titleEl.value = entry.title;
  bodyEl.innerHTML = entry.html;
  pendingImages.length = 0;
  pendingImages.push(...(entry.images || []));
  markEmbeds();
  setEditing(entry.editing ? { n: entry.editing } : null);
  logEl.textContent = `Draft "${draftList.value}" loaded` +
    (entry.editing ? ` (changes to blog ${entry.editing}: publishing updates that post).` : ".") + "\n";
});

document.getElementById("draft-delete").addEventListener("click", () => {
  const name = draftList.value;
  if (!name || !window.confirm(`Delete draft "${name}"?`)) return;
  const drafts = readDrafts();
  delete drafts[name];
  writeDrafts(drafts);
  refreshDraftBar();
  logEl.textContent = `Draft "${name}" deleted.\n`;
});

refreshDraftBar();

// ---------- editing published posts ----------
// Every post (hand-written or editor-made) has the same skeleton: the body
// sits between the view-count paragraph and the closing divs before <script>.
// Only that body, the title, and the matching blog-list / homepage entries
// are rewritten on update: the date, metas and everything else stay as-is.

const VC_MARK = '<p class="view-count" id="view-count"></p>';
const END_MARK = "\n</div>\n</div>\n</div>\n<script>";

const postList = document.getElementById("post-list");
const editModeEl = document.getElementById("edit-mode");
const postNewBtn = document.getElementById("post-new");
let editing = null; // { n } while editing blog n

function setEditing(e) {
  editing = e;
  editModeEl.style.display = e ? "block" : "none";
  editModeEl.innerHTML = e
    ? `<b>Editing <a href="blog${e.n}.html" target="_blank">blog ${e.n}</a>.</b> Publishing updates that post instead of making a new one.`
    : "";
  postNewBtn.style.display = e ? "inline-block" : "none";
  publishBtn.textContent = e ? "update post" : "publish";
}

// embeds loaded from saved HTML lose their editor-only attribute
// and get an editor-only remove button (label comes from CSS, so it adds no
// text to the post; stripped again at publish)
function markEmbeds() {
  bodyEl.querySelectorAll(".embed").forEach((d) => {
    d.setAttribute("contenteditable", "false");
    if (!d.querySelector(".embed-x")) {
      const x = document.createElement("button");
      x.type = "button";
      x.className = "embed-x";
      x.title = "Remove this embed";
      d.prepend(x);
    }
  });
}

bodyEl.addEventListener("click", (e) => {
  const x = e.target.closest(".embed-x");
  if (!x) return;
  e.preventDefault();
  if (window.confirm("Remove this embed?")) x.closest(".embed").remove();
});

function parseBlogList(html) {
  return [...html.matchAll(/href="blogs\/blog(\d+)\.html"><b>([\s\S]*?)<\/b>/g)]
    .map((m) => ({ n: Number(m[1]), title: m[2] }));
}

async function refreshPostList() {
  try {
    const html = await (await fetch("../blog.html", { cache: "no-store" })).text();
    const posts = parseBlogList(html).reverse(); // newest first
    postList.innerHTML = posts.map((p) => {
      const t = new DOMParser().parseFromString(p.title, "text/html").body.textContent;
      return `<option value="${p.n}">${p.n}: ${escapeHtml(t)}</option>`;
    }).join("");
  } catch (e) {
    postList.innerHTML = `<option value="">couldn't load list</option>`;
  }
}

function splitPost(raw) {
  const a = raw.indexOf(VC_MARK);
  const b = raw.lastIndexOf(END_MARK);
  if (a < 0 || b < a) return null;
  return { head: raw.slice(0, a + VC_MARK.length), body: raw.slice(a + VC_MARK.length, b), tail: raw.slice(b) };
}

document.getElementById("post-load").addEventListener("click", async () => {
  const n = Number(postList.value);
  if (!n) return;
  const dirty = bodyEl.textContent.trim() || bodyEl.querySelector("img, iframe") || titleEl.value.trim();
  if (dirty && !window.confirm(`Load blog ${n}? Anything unsaved in the editor will be replaced (save a draft first if you need it).`)) return;

  const pat = getPat();
  if (!pat) { logEl.textContent = "No GitHub token: can't load the post.\n"; return; }
  logEl.textContent = `Loading blog ${n}…\n`;
  try {
    // from the repo (not the live site) so it's never a stale cached copy
    const raw = b64DecodeUtf8((await ghGet(pat, `blogs/blog${n}.html`)).content);
    const parts = splitPost(raw);
    if (!parts) throw new Error("this post doesn't have the usual layout, so it can't be edited here");
    const h1 = raw.match(/<h1 style="margin-top: 5px;">([\s\S]*?)<\/h1>/);
    titleEl.value = h1 ? new DOMParser().parseFromString(h1[1], "text/html").body.textContent : "";
    bodyEl.innerHTML = parts.body.trim() || "<p><br></p>";
    markEmbeds();
    pendingImages.length = 0;
    setEditing({ n });
    logEl.textContent = `Loaded blog ${n}. Make your changes, then press "update post".\n`;
  } catch (e) {
    logEl.textContent = `Couldn't load blog ${n}: ${e.message}\n`;
  }
});

postNewBtn.addEventListener("click", () => {
  if (!window.confirm("Leave this post and start a new one? Unsaved changes will be lost.")) return;
  titleEl.value = "";
  bodyEl.innerHTML = "<p><br></p>";
  pendingImages.length = 0;
  setEditing(null);
  logEl.textContent = "";
});

refreshPostList();

// Commits the editor's content over blog n. Files are only written if they
// actually changed.
async function updatePost(pat, n, title) {
  log(`Fetching the current blog ${n}…`);
  const file = await ghGet(pat, `blogs/blog${n}.html`);
  const raw = b64DecodeUtf8(file.content);
  const parts = splitPost(raw);
  if (!parts) throw new Error(`blog${n}.html doesn't have the usual layout`);

  const taken = new Set((await ghGet(pat, "images")).map((f) => f.name));
  const { contentHtml, usedImages } = serializeContent(n, taken);

  const t = escapeHtml(title);
  let html = parts.head + "\n\n" + contentHtml + "\n" + parts.tail;
  html = html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${t} - a1a.ca</title>`)
    .replace(/(property="og:title" content=")[^"]*(")/, `$1${t} - a1a.ca$2`)
    .replace(/(name="twitter:title" content=")[^"]*(")/, `$1${t} - a1a.ca$2`)
    .replace(/<h1 style="margin-top: 5px;">[\s\S]*?<\/h1>/, `<h1 style="margin-top: 5px;">${t}</h1>`);

  for (const img of usedImages) {
    log(`Uploading images/${img.filename}…`);
    await ghPutNewFile(pat, `images/${img.filename}`, img.base64, `Add image ${img.filename} for blog ${n}`);
  }

  if (html !== raw) {
    log(`Updating blogs/blog${n}.html…`);
    await ghPut(pat, `blogs/blog${n}.html`, {
      base64Content: b64EncodeUtf8(html), message: `Edit blog ${n}: ${title}`, sha: file.sha
    });
  } else {
    log("The post itself didn't change.");
  }

  const blogFile = await ghGet(pat, "blog.html");
  const blogRaw = b64DecodeUtf8(blogFile.content);
  const blogNew = blogRaw.replace(
    new RegExp(`(href="blogs/blog${n}\\.html"><b>)[\\s\\S]*?(</b>)`), `$1${t}$2`
  );
  if (blogNew !== blogRaw) {
    log("Renaming it in the blog list…");
    await ghPut(pat, "blog.html", {
      base64Content: b64EncodeUtf8(blogNew), message: `Rename blog ${n} in blog list`, sha: blogFile.sha
    });
  }

  // homepage teaser only shows the newest post; refresh it if it's this one
  const indexFile = await ghGet(pat, "index.html");
  const indexRaw = b64DecodeUtf8(indexFile.content);
  const teaserRe = /<!--LATEST START-->[\s\S]*<!--LATEST END-->/;
  const oldTeaser = (indexRaw.match(teaserRe) || [""])[0];
  if (oldTeaser.includes(`href="blogs/blog${n}.html"`)) {
    const date = (oldTeaser.match(/<p><b>([^<]*)<\/b><\/p>/) || [, ""])[1];
    const indexNew = indexRaw.replace(teaserRe, buildTeaser(n, title, date));
    if (indexNew !== indexRaw) {
      log("Updating the homepage's latest-blog teaser…");
      await ghPut(pat, "index.html", {
        base64Content: b64EncodeUtf8(indexNew), message: `Update latest blog teaser for edited blog ${n}`, sha: indexFile.sha
      });
    }
  }

  refreshPostList();
  log(`\nUpdated! The changes to blog ${n} will be live at https://a1a.ca/blogs/blog${n}.html in about a minute.`);
}

function buildTeaser(n, title, date) {
  return `<!--LATEST START-->
<h1><a href="blogs/blog${n}.html">${escapeHtml(title)}</a></h1>
<p><b>${date}</b></p>
<div class="text-sample">
<p>
${escapeHtml(textSnippet(150))}<span class="ellipsis">...</span> <a style="font-size: 10pt; text-decoration: none;" href="blogs/blog${n}.html"><b>(read more)</b></a>
</p>
</div>
<!--LATEST END-->`;
}

// ---------- serialization ----------

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// innerHTML + hygiene pass (strip scripts / on* handlers), then swap image
// previews for the site's existing pattern: image wrapped in a link to the
// full-size file, bordered, living in ../images/.
function serializeContent(postNumber, takenNames = new Set()) {
  const clone = bodyEl.cloneNode(true);
  clone.querySelectorAll("script").forEach((s) => s.remove());
  clone.querySelectorAll("*").forEach((el) => {
    [...el.attributes].forEach((a) => {
      if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    });
  });
  clone.querySelectorAll(".embed-x").forEach((x) => x.remove());
  clone.querySelectorAll("[contenteditable]").forEach((el) => el.removeAttribute("contenteditable"));
  clone.querySelectorAll("a[href]").forEach((a) => {
    if (!safeHref(a.getAttribute("href"))) a.replaceWith(...a.childNodes);
  });
  clone.querySelectorAll("iframe").forEach((f) => {
    if (!httpsUrl(f.getAttribute("src") || "")) f.remove();
  });

  const usedImages = [];
  clone.querySelectorAll("img[data-upload-id]").forEach((img) => {
    const entry = pendingImages.find((p) => p.id === img.dataset.uploadId);
    if (!entry) { img.remove(); return; }
    // when editing, skip numbers the post's existing images already use
    let k = usedImages.length + 1;
    while ([...takenNames].some((t) => t.startsWith(`blog${postNumber}img${k}.`))) k++;
    const filename = `blog${postNumber}img${k}.${entry.ext}`;
    takenNames.add(filename);
    usedImages.push({ ...entry, filename });
    const a = document.createElement("a");
    a.href = `../images/${filename}`;
    a.innerHTML = `<img style="border: solid 2px black; max-width: 100%; height: auto;" src="../images/${filename}" alt="${escapeHtml(entry.alt)}">`;
    img.replaceWith(a);
  });

  return { contentHtml: clone.innerHTML.trim(), usedImages };
}

// Plain-text snippet for metas + the homepage "latest" teaser.
function textSnippet(maxLen) {
  const text = bodyEl.textContent.replace(/\s+/g, " ").trim();
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen).replace(/\s+\S*$/, "");
}

// ---------- GitHub API ----------

function b64EncodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

function b64DecodeUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function ghHeaders(pat) {
  return {
    "Authorization": `Bearer ${pat}`,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

async function ghGet(pat, path) {
  const res = await fetch(`${API}/repos/${REPO}/contents/${path}`, { headers: ghHeaders(pat) });
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function ghPut(pat, path, { base64Content, message, sha }) {
  const body = { message, content: base64Content };
  if (sha) body.sha = sha;
  const res = await fetch(`${API}/repos/${REPO}/contents/${path}`, {
    method: "PUT",
    headers: { ...ghHeaders(pat), "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`PUT ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

// PUT for files that should be new — if a previous publish attempt already
// created the file, fetch its sha and overwrite so retries don't 422.
async function ghPutNewFile(pat, path, base64Content, message) {
  try {
    return await ghPut(pat, path, { base64Content, message });
  } catch (e) {
    if (!/422/.test(e.message)) throw e;
    const existing = await ghGet(pat, path);
    return ghPut(pat, path, { base64Content, message, sha: existing.sha });
  }
}

// ---------- publish ----------

// Appends a line; any https:// URL in it becomes a clickable link (new tab).
// Appends nodes instead of using textContent += so earlier links survive.
function log(msg) {
  (msg + "\n").split(/(https:\/\/[^\s]+?)(?=[.,)]?(?:\s|$))/).forEach((part, i) => {
    if (i % 2) {
      const a = document.createElement("a");
      a.href = part;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = part;
      logEl.appendChild(a);
    } else if (part) {
      logEl.appendChild(document.createTextNode(part));
    }
  });
}

function getPat() {
  let pat = localStorage.getItem(PAT_KEY);
  if (!pat) {
    pat = window.prompt(
      "Paste your GitHub personal access token (fine-grained, repo gcscope/a1a, Contents read/write).\nIt will be stored in this browser's localStorage."
    );
    if (pat) localStorage.setItem(PAT_KEY, pat.trim());
  }
  return pat ? pat.trim() : null;
}

publishBtn.addEventListener("click", async () => {
  logEl.textContent = "";

  const user = auth.currentUser;
  if (!user || user.uid !== ADMIN_UID) {
    log("Not signed in as admin — publish aborted.");
    return;
  }

  const title = titleEl.value.trim();
  if (!title) { log("Give the post a title first."); return; }
  if (!bodyEl.textContent.trim() && !bodyEl.querySelector("img, iframe")) {
    log("The post is empty."); return;
  }

  const pat = getPat();
  if (!pat) { log("No GitHub token — publish aborted."); return; }

  publishBtn.disabled = true;
  try {
    if (editing) {
      await updatePost(pat, editing.n, title);
      const drafts = readDrafts();
      if (drafts[title]) { delete drafts[title]; writeDrafts(drafts); refreshDraftBar(); }
      return;
    }

    log("Finding next blog number…");
    const dir = await ghGet(pat, "blogs");
    const numbers = dir
      .map((f) => (f.name.match(/^blog(\d+)\.html$/) || [])[1])
      .filter(Boolean)
      .map(Number);
    // If a previous attempt already created the newest post file but failed
    // partway, reuse that number instead of skipping past it.
    const maxN = Math.max(...numbers);
    const listed = b64DecodeUtf8((await ghGet(pat, "blog.html")).content).includes(`blogs/blog${maxN}.html`);
    const n = listed ? maxN + 1 : maxN;
    log(`This will be blog ${n}.`);

    const { contentHtml, usedImages } = serializeContent(n);

    const now = new Date();
    const pad = (x) => String(x).padStart(2, "0");
    const postDate = `${pad(now.getMonth() + 1)}/${pad(now.getDate())}/${now.getFullYear()}`; // MM/DD/YYYY, like blog7
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const teaserDate = `${months[now.getMonth()]}/${pad(now.getDate())}/${now.getFullYear()}`; // Jul/26/2026, like index.html

    const metaSnippet = escapeHtml(textSnippet(150));

    log("Building post from blogtemplate.html…");
    const template = await (await fetch("blogtemplate.html")).text();
    const postHtml = template
      .replace(/<title>.*<\/title>/, `<title>${escapeHtml(title)} - a1a.ca</title>`)
      .replace(/(<meta name="description" content=")[^"]*(")/, `$1a1a.ca - ${metaSnippet}$2`)
      .replace(/blog1\.html/g, `blog${n}.html`)
      .replace(/(property="og:title" content=")[^"]*(")/, `$1${escapeHtml(title)} - a1a.ca$2`)
      .replace(/(name="twitter:title" content=")[^"]*(")/, `$1${escapeHtml(title)} - a1a.ca$2`)
      .replace(/(property="og:description" content=")[^"]*(")/, `$1${metaSnippet}$2`)
      .replace(/(name="twitter:description" content=")[^"]*(")/, `$1${metaSnippet}$2`)
      .replace(/>#<\/span>/, `>${n}</span>`)
      .replace(/<h1 style="margin-top: 5px;">.*<\/h1>/, `<h1 style="margin-top: 5px;">${escapeHtml(title)}</h1>`)
      .replace(/<p><b>Date<\/b><\/p>/, `<p><b>${postDate}</b></p>`)
      .replace(/<!--Put stuff here-->/, contentHtml);

    for (const img of usedImages) {
      log(`Uploading images/${img.filename}…`);
      await ghPutNewFile(pat, `images/${img.filename}`, img.base64, `Add image ${img.filename} for blog ${n}`);
    }

    log(`Creating blogs/blog${n}.html…`);
    await ghPutNewFile(pat, `blogs/blog${n}.html`, b64EncodeUtf8(postHtml), `Add blog ${n}: ${title}`);

    log("Adding post to the blog list…");
    const blogFile = await ghGet(pat, "blog.html");
    const entry = `<p><a class="i" href="blogs/blog${n}.html"><b>${escapeHtml(title)}</b></a></p>\n`;
    const blogHtml = b64DecodeUtf8(blogFile.content).replace(/<!--BLOGLIST END-->/, entry + "<!--BLOGLIST END-->");
    await ghPut(pat, "blog.html", {
      base64Content: b64EncodeUtf8(blogHtml),
      message: `Update blog list with blog ${n}`,
      sha: blogFile.sha
    });

    log("Updating sitemap.xml…");
    const sitemapFile = await ghGet(pat, "sitemap.xml");
    const sitemapUrl = `https://a1a.ca/blogs/blog${n}.html`;
    let sitemapXml = b64DecodeUtf8(sitemapFile.content);
    if (!sitemapXml.includes(sitemapUrl)) {
      sitemapXml = sitemapXml.replace(/<\/urlset>/, `  <url><loc>${sitemapUrl}</loc></url>\n</urlset>`);
      await ghPut(pat, "sitemap.xml", {
        base64Content: b64EncodeUtf8(sitemapXml),
        message: `Add blog ${n} to sitemap`,
        sha: sitemapFile.sha
      });
    }

    log("Updating the homepage's latest-blog teaser…");
    const indexFile = await ghGet(pat, "index.html");
    const teaser = buildTeaser(n, title, teaserDate);
    const indexHtml = b64DecodeUtf8(indexFile.content).replace(
      /<!--LATEST START-->[\s\S]*<!--LATEST END-->/,
      teaser
    );
    await ghPut(pat, "index.html", {
      base64Content: b64EncodeUtf8(indexHtml),
      message: `Update latest blog teaser to blog ${n}`,
      sha: indexFile.sha
    });

    const drafts = readDrafts();
    if (drafts[title]) {
      delete drafts[title];
      writeDrafts(drafts);
      refreshDraftBar();
    }

    log(`\nPublished! blog ${n} will be live at https://a1a.ca/blogs/blog${n}.html in about a minute.`);
  } catch (err) {
    console.error(err);
    log(`\nFAILED: ${err.message}`);
    log("Steps already completed were committed; nothing links to a missing page, so it's safe. Fix the issue and publish again, or clean up with git.");
    if (/401|403/.test(err.message)) {
      log("(If the token is bad/expired: it's stored as 'a1a_gh_pat' in localStorage — clear it and publish again to re-enter.)");
    }
  } finally {
    publishBtn.disabled = false;
  }
});
