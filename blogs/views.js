// Live view counter for blog posts.
//
// Each post has a doc at blog-views/{slug} holding { count }. On load the
// count is bumped by exactly 1 (once per browser tab session, so refreshing
// doesn't inflate it), then onSnapshot keeps the number on screen live as
// other people open the post.
//
// Included by every blogs/blogN.html and by blogtemplate.html, so posts made
// with the editor get it automatically. Uses the same Firebase project as the
// comment wall; see the Firestore rules note in firestore.rules.

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {
  getFirestore, doc, setDoc, onSnapshot, increment
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { firebaseConfig } from "../firebase-config.js";

const slug = location.pathname.split("/").pop().replace(/\.html?$/, "") || "index";

// Only real posts count (not the template or the editor).
if (/^blog\d+$|^firstblog$/.test(slug)) {
  const db = getFirestore(initializeApp(firebaseConfig));
  const ref = doc(db, "blog-views", slug);

  // Find or create the display element (sits under the post date).
  let el = document.getElementById("view-count");
  if (!el) {
    el = document.createElement("p");
    el.id = "view-count";
    const anchor = document.querySelector(".stuff > p") || document.querySelector(".stuff > h1");
    anchor?.after(el);
  }
  el.className = "view-count";

  const render = (n) => {
    el.textContent = `${n.toLocaleString()} ${n === 1 ? "view" : "views"}`;
  };

  onSnapshot(ref, (snap) => {
    if (snap.exists() && typeof snap.data().count === "number") render(snap.data().count);
  }, (err) => console.warn("view counter:", err.code || err));

  const seenKey = `a1a_viewed_${slug}`;
  if (!sessionStorage.getItem(seenKey)) {
    setDoc(ref, { count: increment(1) }, { merge: true })
      .then(() => sessionStorage.setItem(seenKey, "1"))
      .catch((err) => console.warn("view counter:", err.code || err));
  }
}
