type ReturnPanel = "account" | "lobby";

export function trackAccountSession(mount: string, sharesSession: boolean) {
  const epochKey = `${mount}court-session-change`;
  const returnKey = `${mount}court-session-return`;
  const epoch = () => {
    try { return localStorage.getItem(epochKey); } catch { return null; }
  };
  const initial = epoch();
  const stamp = (value: string | null) => history.replaceState({
    ...history.state, courtSession: value, courtTable: null,
  }, "");

  if (initial !== null && history.state?.courtSession !== initial) stamp(initial);

  let returnPanel: string | null = null;
  try {
    returnPanel = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
  } catch { /* Optional, only used to reopen a panel after an explicit action. */ }

  let reloading = false;
  function reload(panel?: ReturnPanel): void {
    if (reloading) return;
    reloading = true;
    let value = epoch();
    if (panel) {
      value = `${Date.now()}-${Math.random()}`;
      try {
        localStorage.setItem(epochKey, value);
        localStorage.removeItem(`${mount}court-music`);
        localStorage.removeItem(`${mount}court-availability-change`);
      } catch { /* The current document still reloads. */ }
    }
    try {
      sessionStorage.removeItem(`${mount}court-accepted-table`);
      if (panel) sessionStorage.setItem(returnKey, panel);
    } catch { /* Optional storage. */ }
    stamp(value);
    // Keep an unconsumed share link and the current route, but not the old member handoff.
    window.dispatchEvent(new Event("court-session-change"));
    location.reload();
  }

  if (sharesSession) {
    window.addEventListener("storage", event => { if (event.key === epochKey && epoch() !== initial) reload(); });
    window.addEventListener("pageshow", event => { if (event.persisted && epoch() !== initial) reload(); });
  }
  return { returnPanel, reload };
}
