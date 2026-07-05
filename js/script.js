/**
 * script.js
 * -----------------------------------------------------------------------
 * Vanilla JS interaction layer for the Inkwell Blog Reader.
 * No jQuery, no framework — structured so the state/render split maps
 * cleanly onto a future React migration (state -> render -> DOM).
 * -----------------------------------------------------------------------
 */

(function () {
  "use strict";

  // ---------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------
  const PAGE_SIZE = 4;
  const BOOKMARKS_STORAGE_KEY = "suleja-bookmarks";

  const state = {
    posts: [],
    page: 1,
    activePostId: null,
    favorites: new Set(),
    bookmarks: new Set(),
    isLoading: true,
    loadError: null,
  };

  // ---------------------------------------------------------------------
  // DOM references
  // ---------------------------------------------------------------------
  const els = {
    listDesktop: document.getElementById("blogListDesktop"),
    listMobile: document.getElementById("blogListMobile"),
    paginationDesktop: document.getElementById("paginationDesktop"),
    paginationMobile: document.getElementById("paginationMobile"),
    detailContent: document.getElementById("detailContent"),
    offcanvasEl: document.getElementById("blogOffcanvas"),
    readingProgress: document.getElementById("readingProgress"),
    favToastMsg: document.getElementById("favToastMsg"),
    favToastIcon: document.getElementById("favToastIcon"),
    bookmarkBtn: document.getElementById("bookmarkBtn"),
    bookmarksModalEl: document.getElementById("bookmarksModal"),
    bookmarksList: document.getElementById("bookmarksList"),
    bookmarkCount: document.getElementById("bookmarkCount"),
    deleteModalEl: document.getElementById("deleteModal"),
    deletePostTitle: document.getElementById("deletePostTitle"),
    confirmDeleteBtn: document.getElementById("confirmDeleteBtn"),
    confirmDeleteLabel: document.getElementById("confirmDeleteLabel"),
    confirmDeleteSpinner: document.getElementById("confirmDeleteSpinner"),
  };

  const offcanvas = bootstrap.Offcanvas.getOrCreateInstance(els.offcanvasEl);
  const favToast = bootstrap.Toast.getOrCreateInstance(document.getElementById("favToast"), {
    delay: 1800,
  });
  const bookmarksModal = bootstrap.Modal.getOrCreateInstance(els.bookmarksModalEl);
  const deleteModal = bootstrap.Modal.getOrCreateInstance(els.deleteModalEl);
  let pendingDeleteId = null;

  // ---------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------
  function formatDate(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function getPagePosts() {
    const start = (state.page - 1) * PAGE_SIZE;
    return state.posts.slice(start, start + PAGE_SIZE);
  }

  function totalPages() {
    return Math.max(1, Math.ceil(state.posts.length / PAGE_SIZE));
  }

  function findPost(id) {
    return state.posts.find((p) => p.id === id) || null;
  }

  function initTooltips(root = document) {
    root.querySelectorAll('[data-bs-toggle="tooltip"]').forEach((el) => {
      bootstrap.Tooltip.getOrCreateInstance(el);
    });
  }

  function loadBookmarksFromStorage() {
    try {
      const saved = localStorage.getItem(BOOKMARKS_STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.warn("Failed to read bookmarks from storage:", err);
      return [];
    }
  }

  function saveBookmarksToStorage() {
    localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify([...state.bookmarks]));
  }

  function getBookmarkedPosts() {
    return state.posts.filter((post) => state.bookmarks.has(post.id));
  }

  function updateBookmarkBadge() {
    if (els.bookmarkCount) {
      els.bookmarkCount.textContent = state.bookmarks.size;
      els.bookmarkCount.classList.toggle("d-none", state.bookmarks.size === 0);
    }
  }

  function renderBookmarksList() {
    if (!els.bookmarksList) return;

    const bookmarkedPosts = getBookmarkedPosts();

    if (!bookmarkedPosts.length) {
      els.bookmarksList.innerHTML = `
        <div class="text-center text-muted py-3">
          <i class="bi bi-bookmark fs-4 d-block mb-2"></i>
          <p class="small mb-0">No bookmarks yet. Tap the heart on any post to save it here.</p>
        </div>
      `;
      return;
    }

    els.bookmarksList.innerHTML = bookmarkedPosts
      .map((post) => `
        <div class="border rounded p-2 mb-2">
          <button type="button" class="btn btn-link p-0 text-start text-decoration-none w-100" data-open-bookmark="${post.id}">
            <div class="fw-semibold text-dark">${post.title}</div>
            <div class="small text-muted">${post.author}</div>
          </button>
        </div>
      `)
      .join("");

    els.bookmarksList.querySelectorAll("[data-open-bookmark]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = Number(btn.getAttribute("data-open-bookmark"));
        selectPost(id);
        bookmarksModal.hide();
      });
    });
  }

  // ---------------------------------------------------------------------
  // Render: Blog list cards (shared markup for desktop + mobile)
  // ---------------------------------------------------------------------
  function renderCard(post) {
    const isActive = post.id === state.activePostId;
    return `
      <div class="blog-card${isActive ? " active" : ""}"
           role="button"
           tabindex="0"
           data-id="${post.id}"
           aria-current="${isActive ? "true" : "false"}">
        <div class="blog-card-title">${post.title}</div>
        <div class="blog-card-meta">
          <i class="bi bi-person-circle"></i>
          <span>${post.author}</span>
          <span aria-hidden="true">·</span>
          <span>${formatDate(post.date)}</span>
        </div>
        <div class="blog-card-excerpt">${post.excerpt}</div>
      </div>
    `;
  }

  function renderList() {
    if (state.isLoading) {
      renderListLoading();
      return;
    }
    if (state.loadError) {
      renderListError();
      return;
    }

    const pagePosts = getPagePosts();
    const html = pagePosts.length
      ? pagePosts.map(renderCard).join("")
      : `<p class="text-muted text-center small mt-3">No posts found.</p>`;

    els.listDesktop.innerHTML = html;
    els.listMobile.innerHTML = html;

    // Wire click + keyboard activation on every rendered card
    [els.listDesktop, els.listMobile].forEach((container) => {
      container.querySelectorAll(".blog-card").forEach((card) => {
        card.addEventListener("click", onCardActivate);
        if (els.offcanvasEl.contains(card)) {
          offcanvas.hide();
        }
        // card.addEventListener("keydown", (e) => {
        //   if (e.key === "Enter" || e.key === " ") {
        //     e.preventDefault();
        //     onCardActivate(e);
        //   }
        // });
      });
    });
  }

  function renderListLoading() {
    const skeletonCard = `
      <div class="blog-card" aria-hidden="true" style="cursor:default;">
        <span class="placeholder-glow d-block mb-2">
          <span class="placeholder skeleton-line col-9" style="height:0.95rem;"></span>
        </span>
        <span class="placeholder-glow d-block mb-2">
          <span class="placeholder skeleton-line col-6" style="height:0.7rem;"></span>
        </span>
        <span class="placeholder-glow d-block">
          <span class="placeholder skeleton-line col-12" style="height:0.7rem;"></span>
        </span>
      </div>
    `;
    const html = skeletonCard.repeat(PAGE_SIZE);
    els.listDesktop.innerHTML = html;
    els.listMobile.innerHTML = html;
  }

  function renderListError() {
    const html = `
      <div class="text-center text-muted p-4">
        <i class="bi bi-wifi-off fs-3 d-block mb-2"></i>
        <p class="small mb-2">${state.loadError}</p>
        <button type="button" class="btn btn-sm btn-outline-primary" id="retryLoadBtn">
          <i class="bi bi-arrow-clockwise me-1"></i>Retry
        </button>
      </div>
    `;
    els.listDesktop.innerHTML = html;
    els.listMobile.innerHTML = html;
    [els.listDesktop, els.listMobile].forEach((container) => {
      container.querySelector("#retryLoadBtn")?.addEventListener("click", loadPosts);
    });
  }

  function onCardActivate(e) {
    const card = e.currentTarget;
    const id = Number(card.dataset.id);
    selectPost(id);

    // Auto-close the offcanvas if the click happened inside it (mobile)
    if (els.offcanvasEl.contains(card)) {
      offcanvas.hide();
    }
  }

  // ---------------------------------------------------------------------
  // Render: Pagination
  // ---------------------------------------------------------------------
  function renderPagination() {
    if (state.isLoading || state.loadError) {
      els.paginationDesktop.innerHTML = "";
      els.paginationMobile.innerHTML = "";
      return;
    }

    const pages = totalPages();
    const html = [];

    html.push(pageItem("«", state.page - 1, state.page === 1));
    for (let i = 1; i <= pages; i++) {
      html.push(pageItem(String(i), i, false, i === state.page));
    }
    html.push(pageItem("»", state.page + 1, state.page === pages));

    const markup = html.join("");
    els.paginationDesktop.innerHTML = markup;
    els.paginationMobile.innerHTML = markup;

    [els.paginationDesktop, els.paginationMobile].forEach((nav) => {
      nav.querySelectorAll(".page-link").forEach((link) => {
        link.addEventListener("click", (e) => {
          e.preventDefault();
          const target = Number(link.dataset.page);
          if (!target || target < 1 || target > totalPages()) return;
          state.page = target;
          renderList();
          renderPagination();
          // scroll list back to top on page change
          els.listDesktop.scrollTo({ top: 0, behavior: "smooth" });
          els.listMobile.scrollTo({ top: 0, behavior: "smooth" });
        });
      });
    });
  }

  function pageItem(label, targetPage, disabled, active) {
    return `
      <li class="page-item${disabled ? " disabled" : ""}${active ? " active" : ""}">
        <a class="page-link" href="#" data-page="${targetPage}" aria-label="Page ${label}">${label}</a>
      </li>
    `;
  }

  // ---------------------------------------------------------------------
  // Render: Empty state
  // ---------------------------------------------------------------------
  function renderEmptyState() {
    els.detailContent.innerHTML = `
      <div class="empty-state fade-swap">
        <div class="empty-icon">
          <i class="bi bi-journal-richtext"></i>
        </div>
        <h5>Select an article to start reading</h5>
        <p class="mb-0" style="max-width: 320px;">
          Pick an article from the list to see the full story here.
        </p>
      </div>
    `;
    els.readingProgress.style.width = "0%";
  }

  // ---------------------------------------------------------------------
  // Render: Skeleton loader (shown briefly while an article "loads")
  // ---------------------------------------------------------------------
  function renderSkeleton() {
    els.detailContent.innerHTML = `
      <div class="article-card fade-swap">
        <div class="placeholder-glow skeleton-thumb placeholder"></div>
        <div class="article-body">
          <span class="placeholder-glow d-block mb-3">
            <span class="placeholder skeleton-line col-3"></span>
          </span>
          <span class="placeholder-glow d-block mb-2">
            <span class="placeholder skeleton-line col-8" style="height:1.6rem;"></span>
          </span>
          <span class="placeholder-glow d-block mb-4">
            <span class="placeholder skeleton-line col-5"></span>
          </span>
          <span class="placeholder-glow d-block mb-2">
            <span class="placeholder skeleton-line col-12"></span>
          </span>
          <span class="placeholder-glow d-block mb-2">
            <span class="placeholder skeleton-line col-11"></span>
          </span>
          <span class="placeholder-glow d-block mb-2">
            <span class="placeholder skeleton-line col-12"></span>
          </span>
          <span class="placeholder-glow d-block">
            <span class="placeholder skeleton-line col-9"></span>
          </span>
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------
  // Render: Full blog detail (Display article thumbnail, only if available)
  // ---------------------------------------------------------------------
  function renderDetail(post) {
    const isFav = state.bookmarks.has(post.id);
    els.detailContent.innerHTML = `
      <article class="article-card fade-swap">
        ${post.thumbnail ? `<img src="${post.thumbnail}" alt="${post.title}" class="article-thumb" loading="lazy" />` : ''}
        <div class="article-body">
          <span class="badge rounded-pill text-bg-primary mb-3">${post.category}</span>
          <h1 class="article-title">${post.title}</h1>

          <div class="article-meta-row">
            <span class="article-author">
             <i class="bi bi-person-circle"></i>
              ${post.author}
            </span>
            <span class="dot"></span>
            <span><i class="bi bi-calendar3 me-1"></i>Posted ${formatDate(post.date)}</span>
            <span><i class="bi bi-pencil-square me-1"></i>Edited ${formatDate(post.lastEdited)}</span>
            <span><i class="bi bi-clock me-1"></i>${post.readingTime} min read</span>
          </div>

          <div class="article-actions">
            <button type="button"
                    class="btn btn-outline-secondary btn-favorite${isFav ? " is-active" : ""}"
                    id="favBtn"
                    data-bs-toggle="tooltip"
                    data-bs-placement="top"
                    title="${isFav ? "Remove from favorites" : "Add to favorites"}">
              <i class="bi ${isFav ? "bi-heart-fill" : "bi-heart"} me-1"></i>
            </button>
            <a href="add.html?id=${post.id}" class="btn btn-outline-secondary btn-favorite" data-bs-toggle="tooltip" title="Edit this post">
              <i class="bi bi-pencil me-1"></i>
            </a>
          </div>

          <div class="article-prose">
            ${post.content}
          </div>
        </div>
      </article>
    `;

    document.getElementById("favBtn").addEventListener("click", () => toggleFavorite(post.id));
    document.getElementById("deleteBtn").addEventListener("click", () => openDeleteModal(post));
    initTooltips(els.detailContent);
  }

  // ---------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------
  function selectPost(id) {
    if (state.activePostId === id) return;
    state.activePostId = id;
    renderList();
    renderPagination();

    const post = findPost(id);
    if (!post) return;

    // Brief skeleton loading state to simulate a fetch, then swap in content.
    renderSkeleton();
    window.setTimeout(() => {
      renderDetail(post);
      simulateReadingProgress();
    }, 450);
  }

  function showToast(message, iconClass = "bi-heart-fill text-danger") {
    els.favToastMsg.textContent = message;
    els.favToastIcon.className = `bi ${iconClass}`;
    favToast.show();
  }

  function toggleFavorite(id) {
    const isFav = state.bookmarks.has(id);
    if (isFav) {
      state.bookmarks.delete(id);
    } else {
      state.bookmarks.add(id);
    }
    saveBookmarksToStorage();
    updateBookmarkBadge();

    const post = findPost(id);
    if (post) {
      renderDetail(post);
    }
    renderBookmarksList();

    showToast(
      isFav ? `Removed "${post?.title ?? "post"}" from bookmarks` : `Added "${post?.title ?? "post"}" to bookmarks`,
      isFav ? "bi-heart text-muted" : "bi-heart-fill text-danger"
    );
  }

  function openDeleteModal(post) {
    pendingDeleteId = post.id;
    els.deletePostTitle.textContent = post.title;
    deleteModal.show();
  }

  async function confirmDelete() {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    const post = findPost(id);

    els.confirmDeleteBtn.disabled = true;
    els.confirmDeleteLabel.classList.add("d-none");
    els.confirmDeleteSpinner.classList.remove("d-none");

    try {
      const res = await fetch(`${API_BASE_URL}/posts.php?id=${id}`, { method: "DELETE" });
      const result = await res.json();

      if (!res.ok || !result.success) {
        throw new Error(result.error || "Failed to delete post.");
      }

      state.posts = state.posts.filter((p) => p.id !== id);
      state.favorites.delete(id);
      state.page = Math.min(state.page, totalPages());

      if (state.activePostId === id) {
        state.activePostId = null;
        renderEmptyState();
      }

      renderList();
      renderPagination();

      showToast(`Deleted "${post?.title ?? "post"}"`, "bi-trash text-secondary");
    } catch (err) {
      showToast(`Couldn't delete this post: ${err.message}`, "bi-exclamation-triangle-fill text-warning");
      console.error("Delete failed:", err);
    } finally {
      els.confirmDeleteBtn.disabled = false;
      els.confirmDeleteLabel.classList.remove("d-none");
      els.confirmDeleteSpinner.classList.add("d-none");
      pendingDeleteId = null;
      deleteModal.hide();
    }
  }

  els.confirmDeleteBtn.addEventListener("click", confirmDelete);

  if (els.bookmarkBtn) {
    els.bookmarkBtn.addEventListener("click", () => {
      renderBookmarksList();
    });
  }

  // Reading progress bar reacts to scroll position of the detail panel
  function simulateReadingProgress() {
    const panel = document.querySelector(".blog-detail-panel");
    function onScroll() {
      const scrollable = panel.scrollHeight - panel.clientHeight;
      const progress = scrollable > 0 ? (panel.scrollTop / scrollable) * 100 : 0;
      els.readingProgress.style.width = `${Math.min(100, Math.max(0, progress))}%`;
    }
    panel.removeEventListener("scroll", panel._progressHandler || (() => { }));
    panel._progressHandler = onScroll;
    panel.addEventListener("scroll", onScroll);
    onScroll();
  }

  // ---------------------------------------------------------------------
  // Data loading (PHP API)
  // ---------------------------------------------------------------------
  async function loadPosts() {
    state.isLoading = true;
    state.loadError = null;
    renderList();
    renderPagination();

    try {
      const res = await fetch(`${API_BASE_URL}/posts.php`);
      if (!res.ok) throw new Error(`Server responded with ${res.status}`);

      const result = await res.json();
      if (!result.success) throw new Error(result.error || "Unknown API error.");

      state.posts = result.data;
      state.isLoading = false;
      renderBookmarksList();

      // Keep page number in range in case the post count shrank
      state.page = Math.min(state.page, totalPages());
    } catch (err) {
      state.isLoading = false;
      state.loadError = "Couldn't load posts. Check that the API is running.";
      console.error("Failed to load posts:", err);
    }

    renderList();
    renderPagination();
  }

  // ---------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------
  function init() {
    state.bookmarks = new Set(loadBookmarksFromStorage());
    updateBookmarkBadge();
    renderEmptyState();
    initTooltips(document);
    loadPosts();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
