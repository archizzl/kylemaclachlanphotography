// Public pages: clicking a photo (in the photo row or column, or inside a post) opens it bigger.
// On the front page, a contents link (or newer/older under the post) swaps the post in place, so
// the columns keep their scroll.
(function () {
  var viewer = document.getElementById("viewer");
  if (viewer && viewer.showModal) {
    var img = viewer.querySelector("img");
    var text = viewer.querySelector("p");
    document.addEventListener("click", function (ev) {
      var row = ev.target.closest(".photos a, .stack a");
      var inPost = ev.target.closest(".kmp-body img");
      if (!row && !inPost) return;
      ev.preventDefault();
      var src = row ? row.href : inPost.src;
      var alt = (row ? row.querySelector("img") : inPost).alt;
      img.src = src;
      img.alt = alt;
      var caption = row ? row.getAttribute("data-caption") : "";
      var by = row ? row.getAttribute("data-by") : "";
      text.textContent = [caption || alt, by && "from " + by].filter(Boolean).join(" · ");
      viewer.showModal();
    });
    viewer.addEventListener("click", function (ev) {
      if (ev.target === viewer || ev.target.tagName === "BUTTON") viewer.close();
    });
  }

  // "about", under log in and sign up, opens a dialog saying what kmcp is. Escape closes it (the
  // browser does that), and so do the close button and a click outside it; then focus goes back to
  // "about". Without dialog support the button stays hidden.
  var about = document.getElementById("about");
  var aboutLine = document.querySelector(".about-line");
  if (about && aboutLine && about.showModal) {
    var opener = aboutLine.querySelector(".about-open");
    aboutLine.hidden = false;
    opener.addEventListener("click", function () {
      about.showModal();
      loadWiki();
    });
    // The first two paragraphs of Wikipedia's article on headless CMSs, fetched once, on first
    // open, as plain text. If it fails, only the link to the article shows.
    var wikiLoaded = false;
    function loadWiki() {
      var box = about.querySelector(".about-wiki-text");
      if (wikiLoaded || !box || !window.fetch || !window.DOMParser) return;
      wikiLoaded = true;
      fetch("https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&redirects=1&format=json&formatversion=2&origin=*&titles=Headless_content_management_system")
        .then(function (r) { return r.json(); })
        .then(function (data) {
          var html = data.query.pages[0].extract || "";
          var doc = new DOMParser().parseFromString(html, "text/html");
          var paras = Array.prototype.filter.call(doc.querySelectorAll("p"), function (p) {
            return p.textContent.trim();
          }).slice(0, 2);
          paras.forEach(function (src) {
            var p = document.createElement("p");
            p.textContent = src.textContent.trim();
            box.appendChild(p);
          });
        })
        .catch(function () { wikiLoaded = false; });
    }
    about.addEventListener("click", function (ev) {
      // The dialog has no padding of its own, so a click that lands on it is outside the text.
      if (ev.target === about || ev.target.closest(".about-close")) about.close();
    });
    about.addEventListener("close", function () {
      opener.focus();
    });
  }

  var piece = document.querySelector(".front .piece");
  var toc = document.querySelector(".front .toc");
  if (!piece || !toc || !window.fetch || !window.DOMParser) return;

  // The page that came back says which post it shows (the newest, when the address names none).
  function mark(href) {
    toc.querySelectorAll("a").forEach(function (a) {
      var on = a.getAttribute("href") === href;
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  var phone = window.matchMedia("(max-width: 760px)");
  var loading = 0;
  function show(href, push) {
    var n = ++loading;
    return fetch(href, { headers: { accept: "text/html" } })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.text();
      })
      .then(function (body) {
        if (n !== loading) return;
        var doc = new DOMParser().parseFromString(body, "text/html");
        var next = doc.querySelector(".piece");
        var looks = doc.getElementById("looks");
        if (!next) throw new Error("no post");
        piece.innerHTML = next.innerHTML;
        var mine = document.getElementById("looks");
        if (mine && looks) mine.textContent = looks.textContent;
        document.title = doc.title;
        if (push) history.pushState({}, "", href);
        var on = doc.querySelector(".toc a.on");
        mark(on ? on.getAttribute("href") : "");
        piece.scrollTop = 0;
        if (phone.matches) piece.scrollIntoView();
      })
      .catch(function () {
        if (n === loading) location.href = href;
      });
  }

  // On phones the contents fold up into a bar above the post; the button opens them.
  var toggle = toc.querySelector(".toc-toggle");
  function fold(folded) {
    toc.classList.toggle("folded", folded);
    if (toggle) toggle.setAttribute("aria-expanded", String(!folded || !phone.matches));
  }
  fold(true);
  if (phone.addEventListener) phone.addEventListener("change", function () { fold(true); });
  if (toggle)
    toggle.addEventListener("click", function () {
      if (phone.matches) fold(!toc.classList.contains("folded"));
    });

  document.addEventListener("click", function (ev) {
    var a = ev.target.closest(".toc a, .piece a.step");
    if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button) return;
    ev.preventDefault();
    fold(true);
    if (a.classList.contains("on")) return;
    show(a.href, true);
  });
  window.addEventListener("popstate", function () {
    show(location.href, false);
  });
})();
