import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AlertTriangle, ShieldAlert } from "lucide-react";

const GUARD_STATE_KEY = "__phBackGuard";

function isMobileOrCoarse(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(pointer: coarse)")?.matches ||
    window.innerWidth <= 900 ||
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "")
  );
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type?.toLowerCase();
    if (["search", "checkbox", "radio", "button", "submit", "reset"].includes(type)) {
      return false;
    }
    return true;
  }
  return tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function isInsideFormOrModal(el: HTMLElement): boolean {
  if (el.closest(".modal, .modal-backdrop, form")) {
    // Ignore filter/search toolbars that happen to be outside modal
    if (el.closest(".jobs-toolbar-single-row, .parts-toolbar-single-row, .searchbox, .search-wrap")) {
      return false;
    }
    return true;
  }
  return false;
}

function hasHorizontalScrollAncestor(el: HTMLElement | null): boolean {
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    if (cur.scrollWidth > cur.clientWidth + 4) {
      const style = window.getComputedStyle(cur);
      if (style.overflowX === "auto" || style.overflowX === "scroll") {
        return true;
      }
    }
    cur = cur.parentElement;
  }
  return false;
}

export default function MobileBackGuard() {
  const location = useLocation();
  const navigate = useNavigate();

  const [promptState, setPromptState] = useState<{
    mode: "exit" | "unsaved_route";
    pendingHref?: string;
    hasUnsaved: boolean;
  } | null>(null);

  const isDirtyRef = useRef(false);
  const allowingExitRef = useRef(false);
  const guardInstalledRef = useRef(false);

  // Install sentinel history entry on mobile/touch browsers so back-at-root triggers popstate
  const ensureGuardState = useCallback(() => {
    if (!isMobileOrCoarse()) return;
    if (allowingExitRef.current) return;
    const currentState = window.history.state || {};
    if (!currentState[GUARD_STATE_KEY]) {
      window.history.pushState(
        { ...currentState, [GUARD_STATE_KEY]: true },
        "",
        window.location.href
      );
      guardInstalledRef.current = true;
    }
  }, []);

  useEffect(() => {
    ensureGuardState();
  }, [ensureGuardState, location.pathname, location.search]);

  // Track unsaved form/modal edits automatically
  useEffect(() => {
    const onInput = (e: Event) => {
      const target = e.target;
      if (!isEditableElement(target)) return;
      if (target instanceof HTMLElement && isInsideFormOrModal(target)) {
        isDirtyRef.current = true;
      }
    };

    const onSubmit = () => {
      isDirtyRef.current = false;
    };

    const onCustomDirty = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      isDirtyRef.current = Boolean(detail);
    };

    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onInput, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("ph:form-dirty", onCustomDirty);

    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("change", onInput, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("ph:form-dirty", onCustomDirty);
    };
  }, []);

  // Reset dirty flag on route change
  useEffect(() => {
    isDirtyRef.current = false;
  }, [location.pathname]);

  // Warn on tab close / reload when unsaved changes exist
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirtyRef.current || allowingExitRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Prevent accidental Android edge-swipe back gesture in the 22px left/right edge zone
  // without blocking vertical scrolling, horizontal table scrolling, forms, or buttons.
  useEffect(() => {
    if (!isMobileOrCoarse()) return;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const edgeThreshold = 22;
      const nearEdge =
        touch.clientX <= edgeThreshold ||
        touch.clientX >= window.innerWidth - edgeThreshold;

      if (!nearEdge) return;

      const target = e.target instanceof HTMLElement ? e.target : null;
      if (
        target &&
        (target.closest("input, textarea, select, button, a, [role='button'], .qty-stepper") ||
          hasHorizontalScrollAncestor(target))
      ) {
        return;
      }

      e.preventDefault();
    };

    document.addEventListener("touchstart", onTouchStart, { passive: false });
    return () => document.removeEventListener("touchstart", onTouchStart);
  }, []);

  // Intercept browser Back navigation when it would exit Phone Hub (or when form has unsaved edits)
  useEffect(() => {
    const onPopState = () => {
      if (allowingExitRef.current) return;
      if (!isMobileOrCoarse() && !isDirtyRef.current) return;

      const state = window.history.state || {};
      const atBoundary = !state[GUARD_STATE_KEY];

      if (atBoundary || isDirtyRef.current) {
        // Immediately restore sentinel so the app stays mounted while user decides
        window.history.pushState(
          { ...state, [GUARD_STATE_KEY]: true },
          "",
          window.location.href
        );
        setPromptState({
          mode: "exit",
          hasUnsaved: isDirtyRef.current,
        });
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Intercept internal React Router <a href> clicks if there are unsaved changes
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!isDirtyRef.current) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";
      if (!href || href.startsWith("#") || anchor.target === "_blank") return;
      if (href === location.pathname + location.search) return;

      e.preventDefault();
      e.stopPropagation();
      setPromptState({
        mode: "unsaved_route",
        pendingHref: href,
        hasUnsaved: true,
      });
    };

    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [location.pathname, location.search]);

  if (!promptState) return null;

  const handleStay = () => {
    setPromptState(null);
    ensureGuardState();
  };

  const handleConfirmExit = () => {
    const currentPrompt = promptState;
    setPromptState(null);
    isDirtyRef.current = false;

    if (currentPrompt.mode === "unsaved_route" && currentPrompt.pendingHref) {
      navigate(currentPrompt.pendingHref);
      return;
    }

    allowingExitRef.current = true;
    // Go back past our sentinel entry (2 steps if sentinel was just pushed)
    window.history.go(guardInstalledRef.current ? -2 : -1);
    setTimeout(() => {
      allowingExitRef.current = false;
    }, 800);
  };

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 10050 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ph-back-guard-title"
    >
      <div className="modal" style={{ maxWidth: "400px", width: "92vw" }}>
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                background: promptState.hasUnsaved ? "#fef3c7" : "#eff6ff",
                color: promptState.hasUnsaved ? "#d97706" : "#0176d3",
                display: "grid",
                placeItems: "center",
                flexShrink: 0,
              }}
            >
              {promptState.hasUnsaved ? <AlertTriangle size={18} /> : <ShieldAlert size={18} />}
            </div>
            <div>
              <h2 id="ph-back-guard-title" style={{ margin: 0, fontSize: "15.5px" }}>
                {promptState.hasUnsaved ? "Unsaved Changes" : "Exit Phone Hub?"}
              </h2>
              <p style={{ margin: "2px 0 0", fontSize: "12px", color: "#64748b" }}>
                {promptState.hasUnsaved
                  ? "You have unsaved form edits that will be lost."
                  : "Back navigation would leave the Phone Hub app."}
              </p>
            </div>
          </div>
        </div>

        <div className="modal-actions" style={{ marginTop: "16px", justifyContent: "flex-end", gap: "8px" }}>
          <button
            type="button"
            className="primary-btn"
            onClick={handleStay}
            style={{ flex: 1, justifyContent: "center" }}
          >
            Stay on Page
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={handleConfirmExit}
            style={{
              flex: 1,
              justifyContent: "center",
              color: "#b91c1c",
              borderColor: "#fecaca",
              background: "#fef2f2",
            }}
          >
            {promptState.mode === "unsaved_route" ? "Discard & Leave" : "Exit Phone Hub"}
          </button>
        </div>
      </div>
    </div>
  );
}
