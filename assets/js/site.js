/* Валдай Техника — интерактивная логика, плавный скролл и смета */

(() => {
  "use strict";

  const DATA = window.VALDAY_DATA;
  const CART_KEY = "valday_estimate_v1";
  const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const fmtRub = (value) =>
    `${new Intl.NumberFormat("ru-RU").format(Math.round(Number(value) || 0))} ₽`;

  const escapeHtml = (str) =>
    String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");

  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let toastTimer = 0;
  function showToast(message) {
    let el = qs("#valday-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "valday-toast";
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.append(el);
    }
    el.textContent = message;
    el.classList.add("toast--shown");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      el.classList.remove("toast--shown");
    }, 2600);
  }

  /* 1. Локальный Lenis (отключается при prefers-reduced-motion) */
  let lenisInstance = null;
  function initSmoothScroll() {
    if (REDUCED_MOTION || typeof window.Lenis !== "function") return;
    try {
      lenisInstance = new window.Lenis({
        duration: 1.05,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
        touchMultiplier: 1.3
      });
      const raf = (time) => {
        if (!lenisInstance) return;
        lenisInstance.raf(time);
        window.requestAnimationFrame(raf);
      };
      window.requestAnimationFrame(raf);
    } catch (err) {
      console.warn("Lenis initialization skipped:", err);
    }
  }

  /* 2. Каскадная проявка Blur-to-Sharp при скролле и загрузке */
  function initScrollReveal() {
    const blocks = qsa(".reveal-block");
    if (!blocks.length) return;

    if (REDUCED_MOTION || !("IntersectionObserver" in window)) {
      blocks.forEach((b) => b.classList.add("reveal-block--shown"));
      return;
    }

    const revealNow = (el, delayMs = 0) => {
      if (el.classList.contains("reveal-block--shown")) return;
      el.style.setProperty("--reveal-delay", `${Math.min(delayMs, 270)}ms`);
      el.classList.add("reveal-block--shown");
    };

    const viewportH = window.innerHeight || document.documentElement.clientHeight;
    let initialStep = 0;
    blocks.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < viewportH * 1.12) {
        revealNow(el, initialStep * 35);
        initialStep += 1;
      }
    });

    const io = new IntersectionObserver(
      (entries) => {
        let batchIdx = 0;
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          revealNow(entry.target, batchIdx * 45);
          batchIdx += 1;
          io.unobserve(entry.target);
        });
      },
      { threshold: 0.08, rootMargin: "0px 0px -24px 0px" }
    );

    blocks.forEach((el) => {
      if (!el.classList.contains("reveal-block--shown")) {
        io.observe(el);
      }
    });
  }

  /* 3. Адаптивная шапка с измерением строки навигации */
  function initNavbar() {
    const header = qs(".masthead");
    const inner = qs(".masthead__inner", header || document);
    const menu = qs("#site-menu", header || document);
    if (!header || !inner || !menu) return;

    let lastHeaderWidth = 0;
    let isWide = false;

    const applyLayout = (wide) => {
      isWide = wide;
      header.classList.toggle("is-wide", wide);
      if (wide) {
        menu.removeAttribute("popover");
      } else {
        menu.setAttribute("popover", "auto");
      }
    };

    const measure = () => {
      const curWidth = header.getBoundingClientRect().width;
      if (!isWide && curWidth > 0 && curWidth < lastHeaderWidth) return;
      lastHeaderWidth = curWidth;

      const wasOpen = !isWide && menu.matches?.(":popover-open");
      header.classList.add("is-measuring");
      header.classList.add("is-wide");
      menu.removeAttribute("popover");

      const fits = inner.scrollWidth <= inner.clientWidth + 1;
      applyLayout(fits);

      window.requestAnimationFrame(() => {
        header.classList.remove("is-measuring");
        if (wasOpen && !fits && typeof menu.showPopover === "function") {
          try {
            menu.showPopover();
          } catch (err) {
            console.warn("Popover restore skipped:", err);
          }
        }
      });
    };

    if ("ResizeObserver" in window) {
      const ro = new ResizeObserver(measure);
      ro.observe(header);
      ro.observe(menu);
    } else {
      window.addEventListener("resize", measure, { passive: true });
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(measure).catch((err) => {
        console.warn("Font ready check failed:", err);
      });
    }
    measure();
  }

  /* 4. Хранилище сметы (корзины) и модальный <dialog> */
  function readCart() {
    try {
      const raw = window.localStorage.getItem(CART_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.warn("Cart read failed:", err);
      return [];
    }
  }

  function writeCart(items) {
    try {
      window.localStorage.setItem(CART_KEY, JSON.stringify(items));
    } catch (err) {
      console.warn("Cart write failed:", err);
    }
    updateCartUI(items);
  }

  function addToCart(entry) {
    const items = readCart();
    const key = `${entry.kind}:${entry.id}:${entry.deal}`;
    const existing = items.find((it) => it.key === key);
    if (existing) {
      existing.qty += entry.qty || 1;
    } else {
      items.push({
        key,
        kind: entry.kind,
        id: entry.id,
        code: entry.code,
        name: entry.name,
        deal: entry.deal,
        unitLabel: entry.unitLabel,
        unitPrice: Number(entry.unitPrice) || 0,
        qty: entry.qty || 1
      });
    }
    writeCart(items);
    showToast(`Добавлено в смету: ${entry.name}`);
  }

  function findProduct(kind, id) {
    if (!DATA) return null;
    if (kind === "machine") return DATA.machines.find((m) => m.id === id) || null;
    if (kind === "attachment") return DATA.attachments.find((a) => a.id === id) || null;
    return null;
  }

  function updateCartUI(items = readCart()) {
    const count = items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
    qsa("[data-cart-count]").forEach((el) => {
      el.textContent = String(count);
    });

    const body = qs("#cart-items");
    const totalEl = qs("#cart-total-sum");
    const clearBtn = qs("#cart-clear-btn");
    const hiddenOrder = qs("#cart-order-summary");
    if (!body || !totalEl) return;

    if (!items.length) {
      body.innerHTML =
        '<p class="field__hint">В смете пока пусто. Добавьте технику или навесное оборудование из каталога, чтобы получить расчёт доставки и коммерческое предложение.</p>';
      totalEl.textContent = fmtRub(0);
      if (clearBtn) clearBtn.hidden = true;
      if (hiddenOrder) hiddenOrder.value = "";
      return;
    }

    const total = items.reduce((sum, it) => sum + it.unitPrice * it.qty, 0);
    body.innerHTML = items
      .map(
        (it) => `
        <div class="cart-item" data-key="${escapeHtml(it.key)}">
          <div>
            <div class="cart-item__title">${escapeHtml(it.name)}</div>
            <div class="cart-item__meta">${escapeHtml(it.code)} · ${it.deal === "rent" ? "Аренда" : "Покупка"} (${escapeHtml(it.unitLabel)})</div>
          </div>
          <div class="cart-item__price">${fmtRub(it.unitPrice * it.qty)}</div>
          <div class="cart-item__controls">
            <div class="qty-box" aria-label="Количество">
              <button type="button" data-cart-dec="${escapeHtml(it.key)}" aria-label="Уменьшить">−</button>
              <span>${it.qty}</span>
              <button type="button" data-cart-inc="${escapeHtml(it.key)}" aria-label="Увеличить">+</button>
            </div>
            <button type="button" class="cart-item__remove" data-cart-remove="${escapeHtml(it.key)}">Убрать</button>
          </div>
        </div>`
      )
      .join("");

    totalEl.textContent = fmtRub(total);
    if (clearBtn) clearBtn.hidden = false;
    if (hiddenOrder) {
      hiddenOrder.value = items
        .map((it) => `${it.code} ${it.name} [${it.deal === "rent" ? "аренда" : "покупка"}] x${it.qty} = ${fmtRub(it.unitPrice * it.qty)}`)
        .join("; ");
    }
  }

  function initCartDialog() {
    const dialog = qs("#cart-dialog");
    if (!dialog) return;

    const openBtns = qsa("[data-open-cart]");
    openBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        updateCartUI();
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      });
    });

    qsa("[data-close-cart]", dialog).forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
      });
    });

    // Запасной обработчик клика вне диалога для браузеров без closedby
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = outside(e);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e)) dialog.close();
      });
    }

    dialog.addEventListener("click", (e) => {
      const inc = e.target.closest("[data-cart-inc]");
      const dec = e.target.closest("[data-cart-dec]");
      const rem = e.target.closest("[data-cart-remove]");
      if (!inc && !dec && !rem) return;

      const items = readCart();
      const key = (inc || dec || rem).getAttribute(
        inc ? "data-cart-inc" : dec ? "data-cart-dec" : "data-cart-remove"
      );
      const idx = items.findIndex((it) => it.key === key);
      if (idx === -1) return;

      if (inc) items[idx].qty += 1;
      if (dec) {
        items[idx].qty -= 1;
        if (items[idx].qty <= 0) items.splice(idx, 1);
      }
      if (rem) items.splice(idx, 1);
      writeCart(items);
    });

    const clearBtn = qs("#cart-clear-btn", dialog);
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        writeCart([]);
        showToast("Смета очищена");
      });
    }

    document.addEventListener("click", (e) => {
      const addBtn = e.target.closest("[data-add-cart]");
      if (!addBtn) return;
      const kind = addBtn.getAttribute("data-kind") || "machine";
      const id = addBtn.getAttribute("data-id");
      const deal = addBtn.getAttribute("data-deal") || "sale";
      const item = findProduct(kind, id);
      if (!item) return;
      addToCart({
        kind,
        id: item.id,
        code: item.code,
        name: item.name,
        deal,
        unitLabel: deal === "rent" ? "1 смена" : "ед.",
        unitPrice: deal === "rent" ? item.rentPerShift : item.salePrice,
        qty: 1
      });
    });

    updateCartUI();
  }

  /* 5. Валидация форм (:user-invalid + синхронизация aria-invalid) */
  function initForms() {
    const announcer = document.createElement("div");
    announcer.setAttribute("aria-live", "polite");
    announcer.className = "sr-only";
    document.body.append(announcer);

    let announceTimer = 0;
    const flagged = new WeakSet();
    const announced = new WeakSet();
    const supportsUserInvalid =
      typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("selector(:user-invalid)");
    const dirtyMap = new WeakMap();

    const linkError = (el, shown) => {
      const errorId = el.dataset?.error;
      if (!errorId) return;
      const ids = (el.getAttribute("aria-describedby") || "")
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (shown) ids.push(errorId);
      if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
      else el.removeAttribute("aria-describedby");
    };

    const syncAria = (el, shouldAnnounce = false) => {
      if (!el.matches?.("input, select, textarea")) return;
      let isInvalid = false;
      if (supportsUserInvalid) {
        isInvalid = el.matches(":user-invalid");
      } else {
        const st = dirtyMap.get(el);
        isInvalid = Boolean(st?.hasBlurred && !el.validity.valid);
        el.classList.toggle("user-invalid-fallback", isInvalid);
      }

      if (isInvalid) {
        if (shouldAnnounce && !announced.has(el)) {
          const errEl = el.dataset.error ? document.getElementById(el.dataset.error) : null;
          if (errEl) {
            window.clearTimeout(announceTimer);
            announcer.textContent = "";
            announceTimer = window.setTimeout(() => {
              announcer.textContent = errEl.textContent.trim();
            }, 400);
          }
          announced.add(el);
        }
        el.setAttribute("aria-invalid", "true");
        linkError(el, true);
        flagged.add(el);
      } else if (flagged.has(el) || el.getAttribute("aria-invalid") !== "true") {
        el.setAttribute("aria-invalid", "false");
        linkError(el, false);
        flagged.delete(el);
        announced.delete(el);
      }
    };

    qsa("input, select, textarea").forEach((el) => {
      if (!el.hasAttribute("aria-invalid")) el.setAttribute("aria-invalid", "false");
    });

    document.addEventListener(
      "blur",
      (e) => {
        const el = e.target;
        if (el.matches?.("input, select, textarea")) {
          const st = dirtyMap.get(el) || { hasInteracted: false, hasBlurred: false };
          st.hasBlurred = true;
          dirtyMap.set(el, st);
          syncAria(el, true);
        }
      },
      true
    );

    document.addEventListener("input", (e) => {
      const el = e.target;
      if (el.matches?.("input, select, textarea")) {
        const st = dirtyMap.get(el) || { hasInteracted: false, hasBlurred: false };
        st.hasInteracted = true;
        dirtyMap.set(el, st);
        syncAria(el, false);
      }
    });

    document.addEventListener(
      "invalid",
      (e) => {
        const el = e.target;
        dirtyMap.set(el, { hasInteracted: true, hasBlurred: true });
        announced.add(el);
        syncAria(el, false);
      },
      true
    );

    qsa("[data-demo-form]").forEach((form) => {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!form.checkValidity()) {
          const firstInvalid = form.querySelector(":invalid");
          if (firstInvalid) firstInvalid.focus();
          return;
        }
        const status = form.querySelector("[data-form-status]");
        const submitBtn = form.querySelector('button[type="submit"]');
        const refNum = Math.floor(1000 + Math.random() * 8999);
        if (status) {
          status.textContent = `Демо-заявка № ВТ-${refNum} зафиксирована в браузере. В рабочей версии данные уходят менеджеру площадки и на почту.`;
          status.hidden = false;
        }
        if (submitBtn) {
          submitBtn.disabled = true;
          window.setTimeout(() => {
            submitBtn.disabled = false;
          }, 2200);
        }
        if (form.id === "cart-checkout-form") {
          writeCart([]);
        }
        showToast(`Демо-заявка № ВТ-${refNum} принята`);
      });
    });
  }

  /* 6. Главная: быстрый подбор техники по виду работ */
  function initHomePicker() {
    const grid = qs("#picker-results");
    const tabs = qsa("[data-job-filter]");
    if (!grid || !tabs.length || !DATA) return;

    const render = (jobId) => {
      const list = DATA.machines.filter((m) => m.jobs.includes(jobId)).slice(0, 3);
      grid.innerHTML = list
        .map(
          (m) => `
          <article class="machine-card">
            <div class="machine-card__media">
              <img src="${escapeHtml(m.image)}" alt="${escapeHtml(m.imageAlt)}" width="640" height="480" loading="lazy">
              <span class="badge machine-card__badge ${m.availability === "in-stock" ? "badge--stock" : "badge--order"}">${escapeHtml(m.availabilityLabel)}</span>
            </div>
            <div class="machine-card__body">
              <div class="machine-card__code">
                <span>${escapeHtml(m.code)}</span>
                <span>${escapeHtml(m.categoryLabel)}</span>
              </div>
              <h3 class="machine-card__title"><a href="item.html?id=${encodeURIComponent(m.id)}">${escapeHtml(m.name)}</a></h3>
              <p class="machine-card__spec">${escapeHtml(m.metricLabel)} · ${escapeHtml(m.chassis)}</p>
              <div class="machine-card__prices">
                <div>
                  <span class="machine-card__price-lbl">Аренда / смена</span>
                  <span class="machine-card__price-val">${fmtRub(m.rentPerShift)}</span>
                </div>
                <div>
                  <span class="machine-card__price-lbl">Покупка</span>
                  <span class="machine-card__price-val">${fmtRub(m.salePrice)}</span>
                </div>
              </div>
              <div class="machine-card__actions">
                <a class="btn btn--outline btn--sm" href="item.html?id=${encodeURIComponent(m.id)}">Открыть карточку</a>
                <button class="btn btn--dark btn--sm" type="button" data-add-cart data-kind="machine" data-id="${escapeHtml(m.id)}" data-deal="rent">В смету</button>
              </div>
            </div>
          </article>`
        )
        .join("");
    };

    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const job = tab.getAttribute("data-job-filter");
        tabs.forEach((t) => t.setAttribute("aria-pressed", String(t === tab)));
        render(job);
      });
    });

    render(tabs[0].getAttribute("data-job-filter"));
  }

  /* 7. Главная: интерактивный калькулятор аренды и лизинга */
  function initCalculator() {
    const root = qs("#calculator");
    if (!root || !DATA) return;

    const machineSel = qs("#calc-machine", root);
    const modeBtns = qsa("[data-calc-mode]", root);
    const rentFields = qs("#calc-rent-fields", root);
    const leaseFields = qs("#calc-lease-fields", root);
    const shiftsInput = qs("#calc-shifts", root);
    const shiftsOut = qs("#calc-shifts-out", root);
    const attSelect = qs("#calc-attachment", root);
    const deliveryCheck = qs("#calc-delivery", root);
    const advanceInput = qs("#calc-advance", root);
    const advanceOut = qs("#calc-advance-out", root);
    const monthsInput = qs("#calc-months", root);
    const monthsOut = qs("#calc-months-out", root);

    const figLabel = qs("#calc-figure-label", root);
    const figValue = qs("#calc-figure-value", root);
    const row1Lbl = qs("#calc-r1-lbl", root);
    const row1Val = qs("#calc-r1-val", root);
    const row2Lbl = qs("#calc-r2-lbl", root);
    const row2Val = qs("#calc-r2-val", root);
    const row3Lbl = qs("#calc-r3-lbl", root);
    const row3Val = qs("#calc-r3-val", root);
    const addBtn = qs("#calc-add-btn", root);

    if (!machineSel || !figValue) return;

    machineSel.innerHTML = DATA.machines
      .map(
        (m) =>
          `<option value="${escapeHtml(m.id)}">${escapeHtml(m.code)} — ${escapeHtml(m.name)} (${fmtRub(m.salePrice)})</option>`
      )
      .join("");

    if (attSelect) {
      attSelect.innerHTML =
        '<option value="none">Без дополнительного навесного</option>' +
        DATA.attachments
          .map(
            (a) =>
              `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (+${fmtRub(a.rentPerShift)} / смена)</option>`
          )
          .join("");
    }

    let mode = "rent";

    const compute = () => {
      const m = DATA.machines.find((it) => it.id === machineSel.value) || DATA.machines[0];
      const att = attSelect ? DATA.attachments.find((it) => it.id === attSelect.value) : null;

      if (mode === "rent") {
        const shifts = Number(shiftsInput?.value || 5);
        if (shiftsOut) shiftsOut.textContent = `${shifts} см.`;
        const discount = shifts >= 20 ? 0.14 : shifts >= 10 ? 0.08 : shifts >= 5 ? 0.04 : 0;
        const baseRate = m.rentPerShift + (att ? att.rentPerShift : 0);
        const effRate = Math.round(baseRate * (1 - discount));
        const delivery = deliveryCheck?.checked ? 14500 : 0;
        const total = effRate * shifts + delivery;

        figLabel.textContent = "Ориентировочный бюджет аренды";
        figValue.textContent = fmtRub(total);
        row1Lbl.textContent = "Ставка за смену 8 ч";
        row1Val.textContent = `${fmtRub(effRate)}${discount ? ` (−${Math.round(discount * 100)}%)` : ""}`;
        row2Lbl.textContent = "Навесное оборудование";
        row2Val.textContent = att ? `${att.code} (${fmtRub(att.rentPerShift)}/см.)` : "базовый ковш";
        row3Lbl.textContent = "Доставка тралом";
        row3Val.textContent = delivery ? fmtRub(delivery) : "самовывоз";
      } else {
        const advPct = Number(advanceInput?.value || 20);
        const months = Number(monthsInput?.value || 36);
        if (advanceOut) advanceOut.textContent = `${advPct}%`;
        if (monthsOut) monthsOut.textContent = `${months} мес.`;

        const assetPrice = m.salePrice + (att ? att.salePrice : 0);
        const advance = Math.round((assetPrice * advPct) / 100);
        const principal = assetPrice - advance;
        const annualMarkup = 0.095;
        const monthly = Math.round((principal * (1 + annualMarkup * (months / 12))) / months);
        const totalContract = advance + monthly * months;

        figLabel.textContent = "Расчётный ежемесячный платёж";
        figValue.textContent = fmtRub(monthly);
        row1Lbl.textContent = `Аванс (${advPct}%)`;
        row1Val.textContent = fmtRub(advance);
        row2Lbl.textContent = "Стоимость техники с навесным";
        row2Val.textContent = fmtRub(assetPrice);
        row3Lbl.textContent = "Сумма договора за срок";
        row3Val.textContent = fmtRub(totalContract);
      }
    };

    modeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        mode = btn.getAttribute("data-calc-mode");
        modeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
        if (rentFields) rentFields.hidden = mode !== "rent";
        if (leaseFields) leaseFields.hidden = mode !== "lease";
        compute();
      });
    });

    [machineSel, shiftsInput, attSelect, deliveryCheck, advanceInput, monthsInput].forEach((el) => {
      if (!el) return;
      el.addEventListener("input", compute);
      el.addEventListener("change", compute);
    });

    if (addBtn) {
      addBtn.addEventListener("click", () => {
        const m = DATA.machines.find((it) => it.id === machineSel.value) || DATA.machines[0];
        const qty = mode === "rent" ? Number(shiftsInput?.value || 1) : 1;
        addToCart({
          kind: "machine",
          id: m.id,
          code: m.code,
          name: m.name,
          deal: mode === "rent" ? "rent" : "sale",
          unitLabel: mode === "rent" ? "смен" : "ед.",
          unitPrice: mode === "rent" ? m.rentPerShift : m.salePrice,
          qty
        });
      });
    }

    compute();
  }

  /* 8. Каталог техники (catalog.html) — живая фильтрация и moveBefore-сортировка */
  function reorderNodes(container, nodes) {
    const move = Object.hasOwn(Element.prototype, "moveBefore")
      ? (node) => container.moveBefore(node, null)
      : (node) => container.append(node);
    nodes.forEach((n) => move(n));
  }

  function initCatalogPage() {
    const grid = qs("#catalog-grid");
    if (!grid || !DATA) return;

    const searchInput = qs("#catalog-search");
    const catChecks = qsa('input[name="category"]');
    const weightRadios = qsa('input[name="weight"]');
    const formatRadios = qsa('input[name="format"]');
    const sortSel = qs("#catalog-sort");
    const countEl = qs("#catalog-count");
    const statusEl = qs("#catalog-status");
    const emptyEl = qs("#catalog-empty");
    const resetBtns = qsa("[data-reset-filters]");

    // Рендерим карточки один раз, затем только скрываем и переставляем существующие DOM-узлы
    const cardMap = new Map();
    const frag = document.createDocumentFragment();
    DATA.machines.forEach((m) => {
      const card = document.createElement("article");
      card.className = "machine-card";
      card.dataset.id = m.id;
      card.dataset.category = m.category;
      card.dataset.weight = String(m.weightTons);
      card.dataset.availability = m.availability;
      card.dataset.sale = String(m.salePrice);
      card.dataset.rent = String(m.rentPerShift);
      card.dataset.power = String(m.powerKw);
      card.dataset.search = `${m.code} ${m.name} ${m.categoryLabel} ${m.chassis} ${m.mountLabel}`.toLowerCase();

      card.innerHTML = `
        <div class="machine-card__media">
          <img src="${escapeHtml(m.image)}" alt="${escapeHtml(m.imageAlt)}" width="640" height="480" loading="lazy">
          <span class="badge machine-card__badge ${m.availability === "in-stock" ? "badge--stock" : "badge--order"}">${escapeHtml(m.availabilityLabel)}</span>
        </div>
        <div class="machine-card__body">
          <div class="machine-card__code">
            <span>${escapeHtml(m.code)}</span>
            <span>${escapeHtml(m.weightTons)} т · ${escapeHtml(m.powerKw)} кВт</span>
          </div>
          <h2 class="machine-card__title"><a href="item.html?id=${encodeURIComponent(m.id)}">${escapeHtml(m.name)}</a></h2>
          <p class="machine-card__spec">${escapeHtml(m.metricLabel)}. ${escapeHtml(m.mountLabel)}.</p>
          <div class="machine-card__prices">
            <div>
              <span class="machine-card__price-lbl">Аренда / смена</span>
              <span class="machine-card__price-val">${fmtRub(m.rentPerShift)}</span>
            </div>
            <div>
              <span class="machine-card__price-lbl">Покупка</span>
              <span class="machine-card__price-val">${fmtRub(m.salePrice)}</span>
            </div>
          </div>
          <div class="machine-card__actions">
            <a class="btn btn--outline btn--sm" href="item.html?id=${encodeURIComponent(m.id)}">Характеристики</a>
            <button class="btn btn--dark btn--sm" type="button" data-add-cart data-kind="machine" data-id="${escapeHtml(m.id)}" data-deal="sale">В смету</button>
          </div>
        </div>`;
      cardMap.set(m.id, card);
      frag.append(card);
    });
    grid.append(frag);

    // Чтение параметров URL (cat, mode)
    const params = new URLSearchParams(window.location.search);
    const paramCat = params.get("cat");
    if (paramCat) {
      catChecks.forEach((ch) => {
        ch.checked = ch.value === paramCat;
      });
    }
    const paramFormat = params.get("format");
    if (paramFormat) {
      formatRadios.forEach((r) => {
        r.checked = r.value === paramFormat;
      });
    }

    const applyFilters = () => {
      const term = (searchInput?.value || "").trim().toLowerCase();
      const selectedCats = catChecks.filter((c) => c.checked).map((c) => c.value);
      const weightBand = weightRadios.find((r) => r.checked)?.value || "all";
      const format = formatRadios.find((r) => r.checked)?.value || "all";
      const sortBy = sortSel?.value || "stock";

      const allCards = Array.from(cardMap.values());
      const visible = [];

      allCards.forEach((card) => {
        const catOk = !selectedCats.length || selectedCats.includes(card.dataset.category);
        const w = Number(card.dataset.weight);
        let weightOk = true;
        if (weightBand === "light") weightOk = w < 2.7;
        if (weightBand === "medium") weightOk = w >= 2.7 && w <= 3.7;
        if (weightBand === "heavy") weightOk = w > 3.7;

        let fmtOk = true;
        if (format === "in-stock") fmtOk = card.dataset.availability === "in-stock";
        const searchOk = !term || card.dataset.search.includes(term);

        const match = catOk && weightOk && fmtOk && searchOk;
        card.hidden = !match;
        if (match) visible.push(card);
      });

      const dealMode = format === "rent" ? "rent" : "sale";
      allCards.forEach((card) => {
        const btn = qs("[data-add-cart]", card);
        if (btn) {
          btn.setAttribute("data-deal", dealMode);
          btn.textContent = dealMode === "rent" ? "В аренду" : "В смету";
        }
      });

      const sorted = [...visible].sort((a, b) => {
        if (sortBy === "price-asc") return Number(a.dataset[dealMode]) - Number(b.dataset[dealMode]);
        if (sortBy === "price-desc") return Number(b.dataset[dealMode]) - Number(a.dataset[dealMode]);
        if (sortBy === "weight-asc") return Number(a.dataset.weight) - Number(b.dataset.weight);
        if (sortBy === "power-desc") return Number(b.dataset.power) - Number(a.dataset.power);
        const sa = a.dataset.availability === "in-stock" ? 0 : 1;
        const sb = b.dataset.availability === "in-stock" ? 0 : 1;
        return sa - sb || Number(a.dataset.sale) - Number(b.dataset.sale);
      });

      reorderNodes(grid, sorted);

      if (countEl) {
        countEl.textContent = `Показано позиций: ${visible.length} из ${allCards.length}`;
      }
      if (statusEl) {
        statusEl.textContent = `Найдено ${visible.length} из ${allCards.length}`;
      }
      if (emptyEl) {
        emptyEl.hidden = visible.length > 0;
      }
    };

    const resetAll = () => {
      if (searchInput) searchInput.value = "";
      catChecks.forEach((c) => {
        c.checked = false;
      });
      weightRadios.forEach((r) => {
        r.checked = r.value === "all";
      });
      formatRadios.forEach((r) => {
        r.checked = r.value === "all";
      });
      if (sortSel) sortSel.value = "stock";
      applyFilters();
    };

    if (searchInput) searchInput.addEventListener("input", applyFilters);
    catChecks.forEach((c) => c.addEventListener("change", applyFilters));
    weightRadios.forEach((r) => r.addEventListener("change", applyFilters));
    formatRadios.forEach((r) => r.addEventListener("change", applyFilters));
    if (sortSel) sortSel.addEventListener("change", applyFilters);
    resetBtns.forEach((btn) => btn.addEventListener("click", resetAll));

    applyFilters();
  }

  /* 9. Карточка машины (item.html): характеристики и совместимое навесное */
  function initItemPage() {
    const titleEl = qs("#item-title");
    if (!titleEl || !DATA) return;

    const params = new URLSearchParams(window.location.search);
    const id = params.get("id") || "vt-ex26";
    const machine = DATA.machines.find((m) => m.id === id) || DATA.machines[0];

    document.title = `${machine.name} — Валдай Техника`;
    const bcName = qs("#item-breadcrumb");
    if (bcName) bcName.textContent = machine.code;
    const codeEl = qs("#item-code");
    if (codeEl) codeEl.textContent = `${machine.code} · ${machine.categoryLabel}`;
    titleEl.textContent = machine.name;
    const leadEl = qs("#item-lead");
    if (leadEl) leadEl.textContent = machine.lead;
    const badgeEl = qs("#item-badge");
    if (badgeEl) {
      badgeEl.textContent = machine.availabilityLabel;
      badgeEl.className = `badge ${machine.availability === "in-stock" ? "badge--stock" : "badge--order"}`;
    }
    const imgEl = qs("#item-image");
    if (imgEl) {
      imgEl.src = machine.image;
      imgEl.alt = machine.imageAlt;
    }

    const s1 = qs("#item-stat-weight");
    const s2 = qs("#item-stat-power");
    const s3 = qs("#item-stat-flow");
    if (s1) s1.textContent = `${machine.weightTons} т`;
    if (s2) s2.textContent = `${machine.powerKw} кВт`;
    if (s3) s3.textContent = `${machine.hydFlowLpm} л/мин`;

    const saleEl = qs("#item-sale-price");
    const rentEl = qs("#item-rent-price");
    if (saleEl) saleEl.textContent = fmtRub(machine.salePrice);
    if (rentEl) rentEl.textContent = `${fmtRub(machine.rentPerShift)} / смена`;

    const quickSwitch = qs("#item-switcher");
    if (quickSwitch) {
      quickSwitch.innerHTML = DATA.machines
        .slice(0, 6)
        .map(
          (m) =>
            `<a class="chip-link${m.id === machine.id ? " chip-link--active" : ""}" href="item.html?id=${encodeURIComponent(m.id)}">${escapeHtml(m.code)}</a>`
        )
        .join("");
    }

    const specsBody = qs("#item-specs-body");
    if (specsBody) {
      specsBody.innerHTML = machine.specs
        .map(
          ([k, v]) => `<tr><th scope="row">${escapeHtml(k)}</th><td data-label="Значение" class="data-table__num">${escapeHtml(v)}</td></tr>`
        )
        .join("");
    }

    const directCartBtn = qs("#item-add-direct");
    if (directCartBtn) {
      directCartBtn.setAttribute("data-id", machine.id);
    }

    const compatList = qs("#compat-list");
    const dealBtns = qsa("[data-bundle-deal]");
    const shiftsWrap = qs("#bundle-shifts-wrap");
    const shiftsSel = qs("#bundle-shifts");
    const sumTotal = qs("#bundle-total");
    const sumMachine = qs("#bundle-machine-sum");
    const sumAtt = qs("#bundle-att-sum");
    const sumCount = qs("#bundle-att-count");
    const sumBtn = qs("#bundle-add-btn");
    const hiddenBundle = qs("#item-bundle-field");

    const compatibles = machine.compatibleAttachments
      .map((aid) => DATA.attachments.find((a) => a.id === aid))
      .filter(Boolean);

    let bundleDeal = "sale";

    const renderCompat = () => {
      if (!compatList) return;
      compatList.innerHTML = compatibles
        .map(
          (a) => `
          <label class="rig-item">
            <input type="checkbox" value="${escapeHtml(a.id)}" data-compat-check>
            <span>
              <span class="rig-item__name">${escapeHtml(a.name)}</span><br>
              <span class="rig-item__spec">${escapeHtml(a.specShort)} · масса ${a.weightKg} кг</span>
            </span>
            <span class="rig-item__price" data-att-price="${escapeHtml(a.id)}">${fmtRub(bundleDeal === "rent" ? a.rentPerShift : a.salePrice)}${bundleDeal === "rent" ? " / см." : ""}</span>
          </label>`
        )
        .join("");
    };

    const recalcBundle = () => {
      const shifts = bundleDeal === "rent" ? Number(shiftsSel?.value || 2) : 1;
      const checkedIds = qsa("[data-compat-check]:checked", compatList).map((el) => el.value);
      const selectedAtts = checkedIds
        .map((aid) => compatibles.find((a) => a.id === aid))
        .filter(Boolean);

      const basePrice = (bundleDeal === "rent" ? machine.rentPerShift : machine.salePrice) * shifts;
      const attPrice = selectedAtts.reduce(
        (sum, a) => sum + (bundleDeal === "rent" ? a.rentPerShift : a.salePrice) * shifts,
        0
      );

      qsa("[data-att-price]", compatList).forEach((node) => {
        const a = compatibles.find((it) => it.id === node.getAttribute("data-att-price"));
        if (a) {
          node.textContent =
            bundleDeal === "rent" ? `${fmtRub(a.rentPerShift)} / см.` : fmtRub(a.salePrice);
        }
      });

      if (sumMachine) sumMachine.textContent = fmtRub(basePrice);
      if (sumAtt) sumAtt.textContent = fmtRub(attPrice);
      if (sumCount) sumCount.textContent = `${selectedAtts.length} поз.`;
      if (sumTotal) sumTotal.textContent = fmtRub(basePrice + attPrice);
      if (hiddenBundle) {
        const attNames = selectedAtts.map((a) => a.code).join(", ") || "без навесного";
        hiddenBundle.value = `${machine.code} (${bundleDeal === "rent" ? `аренда ${shifts} см.` : "покупка"}) + ${attNames} = ${fmtRub(basePrice + attPrice)}`;
      }
    };

    renderCompat();
    recalcBundle();

    if (compatList) compatList.addEventListener("change", recalcBundle);
    if (shiftsSel) shiftsSel.addEventListener("change", recalcBundle);

    dealBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        bundleDeal = btn.getAttribute("data-bundle-deal");
        dealBtns.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
        if (shiftsWrap) shiftsWrap.hidden = bundleDeal !== "rent";
        recalcBundle();
      });
    });

    if (sumBtn) {
      sumBtn.addEventListener("click", () => {
        const shifts = bundleDeal === "rent" ? Number(shiftsSel?.value || 2) : 1;
        addToCart({
          kind: "machine",
          id: machine.id,
          code: machine.code,
          name: machine.name,
          deal: bundleDeal,
          unitLabel: bundleDeal === "rent" ? "смен" : "ед.",
          unitPrice: bundleDeal === "rent" ? machine.rentPerShift : machine.salePrice,
          qty: shifts
        });

        const checkedIds = qsa("[data-compat-check]:checked", compatList).map((el) => el.value);
        checkedIds.forEach((aid) => {
          const att = compatibles.find((a) => a.id === aid);
          if (!att) return;
          addToCart({
            kind: "attachment",
            id: att.id,
            code: att.code,
            name: att.name,
            deal: bundleDeal,
            unitLabel: bundleDeal === "rent" ? "смен" : "ед.",
            unitPrice: bundleDeal === "rent" ? att.rentPerShift : att.salePrice,
            qty: shifts
          });
        });

        const dialog = qs("#cart-dialog");
        if (dialog && typeof dialog.showModal === "function") dialog.showModal();
      });
    }
  }

  /* 10. Страница навесного оборудования (attachments.html) */
  function initAttachmentsPage() {
    const grid = qs("#rig-grid");
    if (!grid || !DATA) return;

    const tabs = qsa("[data-att-cat]");
    const searchInput = qs("#att-search");
    const countEl = qs("#att-count");

    const cards = DATA.attachments.map((a) => {
      const card = document.createElement("article");
      card.className = "machine-card rig-card";
      card.dataset.category = a.category;
      card.dataset.search = `${a.code} ${a.name} ${a.carrierClass} ${a.specShort} ${a.desc}`.toLowerCase();
      card.innerHTML = `
        <div class="machine-card__media">
          <img src="${escapeHtml(a.image)}" alt="${escapeHtml(a.name)} — сменное навесное оборудование" width="640" height="480" loading="lazy">
          <span class="badge machine-card__badge badge--stock">В наличии: ${a.stockCount} шт.</span>
        </div>
        <div class="machine-card__body">
          <div class="machine-card__code">
            <span>${escapeHtml(a.code)}</span>
            <span>${a.weightKg} кг</span>
          </div>
          <h2 class="machine-card__title">${escapeHtml(a.name)}</h2>
          <p class="machine-card__spec">${escapeHtml(a.specShort)}. ${escapeHtml(a.desc)}</p>
          <p class="field__hint">Носитель: ${escapeHtml(a.carrierClass)}</p>
          <div class="machine-card__prices">
            <div>
              <span class="machine-card__price-lbl">Аренда / смена</span>
              <span class="machine-card__price-val">${fmtRub(a.rentPerShift)}</span>
            </div>
            <div>
              <span class="machine-card__price-lbl">Покупка</span>
              <span class="machine-card__price-val">${fmtRub(a.salePrice)}</span>
            </div>
          </div>
          <div class="machine-card__actions">
            <button class="btn btn--outline btn--sm" type="button" data-add-cart data-kind="attachment" data-id="${escapeHtml(a.id)}" data-deal="rent">Аренда в смету</button>
            <button class="btn btn--dark btn--sm" type="button" data-add-cart data-kind="attachment" data-id="${escapeHtml(a.id)}" data-deal="sale">Купить</button>
          </div>
        </div>`;
      grid.append(card);
      return card;
    });

    let activeCat = "all";
    const apply = () => {
      const q = (searchInput?.value || "").trim().toLowerCase();
      let shown = 0;
      cards.forEach((c) => {
        const ok = (activeCat === "all" || c.dataset.category === activeCat) && (!q || c.dataset.search.includes(q));
        c.hidden = !ok;
        if (ok) shown += 1;
      });
      if (countEl) countEl.textContent = `Позиций: ${shown} из ${cards.length}`;
    };

    tabs.forEach((t) => {
      t.addEventListener("click", () => {
        activeCat = t.getAttribute("data-att-cat");
        tabs.forEach((b) => b.setAttribute("aria-pressed", String(b === t)));
        apply();
      });
    });

    if (searchInput) searchInput.addEventListener("input", apply);
    apply();
  }

  /* 11. Таблица регламентов ТО (service.html) */
  function initServicePage() {
    const body = qs("#service-schedule-body");
    if (!body || !DATA) return;
    body.innerHTML = DATA.maintenanceSchedule
      .map(
        (row) => `
        <tr>
          <th scope="row">${escapeHtml(row.interval)} — ${escapeHtml(row.label)}</th>
          <td data-label="Двигатель">${escapeHtml(row.engine)}</td>
          <td data-label="Гидравлика">${escapeHtml(row.hydraulics)}</td>
          <td data-label="Ходовая и пальцы">${escapeHtml(row.chassis)}</td>
          <td data-label="Время работ" class="data-table__num">${escapeHtml(row.duration)}</td>
          <td data-label="Демо-стоимость" class="data-table__num">${escapeHtml(row.priceDemo)}</td>
        </tr>`
      )
      .join("");
  }

  /* 12. Список наличия на складе на главной */
  function initHomeStock() {
    const container = qs("#home-stock-list");
    if (!container || !DATA) return;
    const rows = DATA.machines.slice(0, 6);
    container.innerHTML = rows
      .map(
        (m) => `
        <div class="stock-row">
          <div>
            <span class="stock-row__code">${escapeHtml(m.code)} · ${escapeHtml(m.mountLabel)}</span>
            <a class="stock-row__name" href="item.html?id=${encodeURIComponent(m.id)}">${escapeHtml(m.name)}</a>
          </div>
          <div class="stock-row__meta">${escapeHtml(m.metricLabel)}</div>
          <div class="stock-row__price">
            ${fmtRub(m.rentPerShift)} / см.
            <span class="stock-row__sub">${fmtRub(m.salePrice)}</span>
          </div>
          <span class="badge ${m.availability === "in-stock" ? "badge--stock-dark" : "badge--order-dark"}">${escapeHtml(m.availabilityLabel)}</span>
        </div>`
      )
      .join("");
  }

  document.addEventListener("DOMContentLoaded", () => {
    initSmoothScroll();
    initNavbar();
    initCartDialog();
    initForms();
    initHomePicker();
    initHomeStock();
    initCalculator();
    initCatalogPage();
    initItemPage();
    initAttachmentsPage();
    initServicePage();
    initScrollReveal();
  });
})();
