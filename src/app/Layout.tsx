import React, { useState, useEffect, useCallback } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  Smartphone,
  Package,
  ClipboardList,
  Wrench,
  CheckCircle2,
  CheckSquare,
  Truck,
  BarChart3,
  Menu,
  ChevronRight,
  ChevronLeft,
  X,
  LogOut,
  LogIn,
  ShieldCheck,
  UserCheck,
  ChevronDown,
  Users,
  KeyRound,
  Eye,
  EyeOff,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { getIncomingPendingHandoverCount } from "@/features/handovers/deviceHandovers";

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  workshop_manager: "Workshop Manager",
  technician: "Technician",
  inventory: "Inventory / Warehouse",
  qc_inspector: "QC Inspector",
  procurement: "Procurement",
  manager: "Manager",
  owner_qc: "Owner QC",
  intake: "Intake Staff",
  manager_team: "Workshop Coordinator",
};

function formatRoleLabel(role?: string | null): string {
  if (!role) return "No Verified Role";
  const key = role.trim().toLowerCase();
  if (ROLE_LABELS[key]) return ROLE_LABELS[key];
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  roles: string[]; // which roles can see this
}

const allNavItems: NavItem[] = [
  {
    label: "Dashboard",
    to: "/",
    icon: LayoutDashboard,
    roles: ["owner", "workshop_manager", "technician", "inventory", "qc_inspector", "procurement", "manager", "owner_qc", "intake", "manager_team"],
  },
  {
    label: "Phone & Warehouse",
    to: "/devices",
    icon: Smartphone,
    roles: ["owner", "workshop_manager", "manager", "intake", "inventory", "qc_inspector", "owner_qc"],
  },
  {
    label: "Customer Phones",
    to: "/customers",
    icon: UserCheck,
    roles: ["owner", "workshop_manager", "manager", "intake", "manager_team"],
  },
  {
    label: "Repair Job Cards",
    to: "/jobs",
    icon: ClipboardList,
    roles: ["owner", "workshop_manager", "technician", "manager", "manager_team"],
  },
  {
    label: "Quality Control",
    to: "/qc",
    icon: CheckCircle2,
    roles: ["owner", "workshop_manager", "qc_inspector", "manager", "owner_qc", "intake", "manager_team"],
  },
  {
    label: "Handover & OTP",
    to: "/handovers",
    icon: ShieldCheck,
    roles: ["owner", "workshop_manager", "manager", "owner_qc", "manager_team"],
  },
  {
    label: "Spare Parts Stock",
    to: "/parts",
    icon: Wrench,
    roles: ["owner", "workshop_manager", "technician", "inventory", "procurement", "manager"],
  },
  {
    label: "Suppliers & Purchases",
    to: "/suppliers",
    icon: Truck,
    roles: ["owner", "workshop_manager", "inventory", "procurement", "manager"],
  },
  {
    label: "Stock Received",
    to: "/goods-receipts",
    icon: Package,
    roles: ["owner", "workshop_manager", "inventory", "procurement"],
  },
  {
    label: "Reports & Analytics",
    to: "/reports",
    icon: BarChart3,
    roles: ["owner", "workshop_manager", "inventory", "procurement", "manager"],
  },
  {
    label: "Staff & Technicians",
    to: "/staff",
    icon: Users,
    roles: ["owner", "workshop_manager"],
  },
];

export default function Layout() {
  const [open, setOpen] = useState(false);
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);
  const [desktopCollapsed, setDesktopCollapsed] = useState(() => {
    try {
      return localStorage.getItem("ph_desktop_sidebar_collapsed") === "true";
    } catch {
      return false;
    }
  });

  const navigate = useNavigate();
  const location = useLocation();

  function openChangePasswordModal() {
    setNewPwd("");
    setConfirmPwd("");
    setShowNewPwd(false);
    setPwdError(null);
    setPwdSuccess(null);
    setPwdModalOpen(true);
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (newPwd.length < 6) {
      setPwdError("Password kam se kam 6 characters ka hona chahiye.");
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError("Dono passwords match nahi kar rahe.");
      return;
    }
    if (!supabase) {
      setPwdError("Supabase configured nahi hai.");
      return;
    }
    setPwdBusy(true);
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password: newPwd });
      if (updErr) throw updErr;
      setPwdSuccess("Password successfully update ho gaya!");
      setNewPwd("");
      setConfirmPwd("");
    } catch (err: any) {
      setPwdError(err?.message || "Password update karne me error aaya.");
    } finally {
      setPwdBusy(false);
    }
  }

  function handleMenuToggle() {
    if (window.innerWidth <= 768) {
      setOpen((prev) => !prev);
    } else {
      setDesktopCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem("ph_desktop_sidebar_collapsed", String(next));
        } catch { }
        return next;
      });
    }
  }

  // Keyboard shortcut Ctrl+B / Cmd+B for instant desktop sidebar collapse
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        handleMenuToggle();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const { user, profile, role, isLoading, isAuthorizedForFifo, signOut, error } = useAuth();
  const [pendingHandoverCount, setPendingHandoverCount] = useState(0);

  const refreshHandoverBadge = useCallback(async () => {
    if (!user?.id) {
      setPendingHandoverCount(0);
      return;
    }
    const cnt = await getIncomingPendingHandoverCount(user.id, role).catch(() => 0);
    setPendingHandoverCount(cnt);
  }, [user?.id, role]);

  useEffect(() => {
    refreshHandoverBadge();
  }, [refreshHandoverBadge, location.pathname]);

  useEffect(() => {
    const onUpdate = () => {
      refreshHandoverBadge();
    };
    window.addEventListener("ph:handover-updated", onUpdate);
    window.addEventListener("focus", onUpdate);
    return () => {
      window.removeEventListener("ph:handover-updated", onUpdate);
      window.removeEventListener("focus", onUpdate);
    };
  }, [refreshHandoverBadge]);

  // Strict Security Rule: Never default a missing or invalid role to 'owner'
  const currentRole = role || null;

  // Filter links by verified current role: if role is missing/unverified, deny protected links
  const filteredLinks = currentRole
    ? allNavItems.filter((item) => {
      if (currentRole === "owner") return true;
      return item.roles.includes(currentRole);
    })
    : [];

  const userInitial = profile?.full_name
    ? profile.full_name[0].toUpperCase()
    : user?.email
      ? user.email[0].toUpperCase()
      : "PH";

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? "open" : ""} ${desktopCollapsed ? "collapsed" : ""}`}>
        <div className="brand" title={desktopCollapsed ? "Phone Hub Mobile Repair Workshop" : undefined}>
          <div className="brand-mark">PH</div>
          <div className="brand-text">
            <b>PHONE HUB</b>
            <small>MOBILE REPAIR WORKSHOP</small>
          </div>
          <button className="close-nav" onClick={() => setOpen(false)}>
            <X size={18} />
          </button>
        </div>

        {/* Navigation list */}
        <nav>
          {filteredLinks.map(({ label, to, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              onClick={() => setOpen(false)}
              title={label}
            >
              <Icon size={18} />
              <span style={{ flex: 1 }}>{label}</span>
              {to === "/handovers" && pendingHandoverCount > 0 && !desktopCollapsed && (
                <span
                  style={{
                    background: "#f59e0b",
                    color: "#ffffff",
                    borderRadius: "999px",
                    fontSize: "10.5px",
                    fontWeight: 800,
                    padding: "1px 7px",
                    lineHeight: 1.5,
                  }}
                >
                  {pendingHandoverCount}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Bottom Profile & Role Card */}
        <div className="sidebar-bottom" title={desktopCollapsed ? profile?.full_name || user?.email || "User Profile" : undefined}>
          <div className="avatar">{userInitial}</div>
          <div className="user-info-text" style={{ overflow: "hidden", flex: 1 }}>
            <b
              style={{
                fontSize: "12px",
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
                display: "block",
              }}
            >
              {profile?.full_name || (user?.email ? user.email.split("@")[0] : "Admin Staff")}
            </b>
            <small
              style={{
                textTransform: "capitalize",
                color: isAuthorizedForFifo ? "#86efac" : "rgba(203, 213, 225, 0.72)",
                fontWeight: 600,
              }}
            >
              {currentRole ? `${formatRoleLabel(currentRole)} Access` : "Unverified / No Access"}
            </small>
          </div>

          {user && (
            <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
              <button
                type="button"
                onClick={openChangePasswordModal}
                title="Change Password"
                style={{
                  background: "transparent",
                  border: 0,
                  cursor: "pointer",
                  padding: 4,
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <KeyRound size={15} className="muted" />
              </button>
              <button
                type="button"
                onClick={() => signOut()}
                title="Sign out of Supabase"
                style={{
                  background: "transparent",
                  border: 0,
                  cursor: "pointer",
                  padding: 4,
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <LogOut size={16} className="muted" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {open && <div className="scrim" onClick={() => setOpen(false)} />}

      <main className={`main ${desktopCollapsed ? "collapsed" : ""}`}>
        <header className="topbar">
          <button
            type="button"
            className="menu-btn desktop-collapse-btn"
            onClick={handleMenuToggle}
            title={desktopCollapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
            aria-label="Toggle navigation sidebar"
          >
            {desktopCollapsed ? (
              <ChevronRight size={19} strokeWidth={2.5} />
            ) : (
              <ChevronLeft size={19} strokeWidth={2.5} />
            )}
          </button>

          <div className="topbar-brand">
            <span className="mobile-brand-mark">PH</span>
            <b className="mobile-title" style={{ color: "#ffffff" }}>Phone Hub</b>
            <div
              className="desktop-title"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                background: "rgba(255, 255, 255, 0.16)",
                border: "1px solid rgba(255, 255, 255, 0.3)",
                borderRadius: "999px",
                padding: "4px 14px 4px 5px",
                color: "#ffffff",
                fontSize: "12.5px",
                fontWeight: 600,
              }}
            >
              <span
                style={{
                  width: "24px",
                  height: "24px",
                  borderRadius: "50%",
                  background: "#ffffff",
                  color: "#0176d3",
                  display: "grid",
                  placeItems: "center",
                  fontSize: "10px",
                  fontWeight: 800,
                  flexShrink: 0,
                }}
              >
                PH
              </span>
              <span>Phone Hub Mobile Repair Workshop</span>
              <small className="desktop-subtitle" style={{ color: "#dbeafe", fontWeight: 500 }}>
                / Workshop Operations
              </small>
            </div>
          </div>

          <div className="top-right">
            {/* Fixed Verified Role Badge (reflects signed-in user's assigned DB role) */}
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span className="role-preview-label" style={{ fontSize: "11px", color: "#ffffff", fontWeight: 600 }}>
                Role:
              </span>
              <span
                title={
                  isLoading && !currentRole
                    ? "Verifying account role..."
                    : currentRole
                      ? `Assigned account role: ${formatRoleLabel(currentRole)}`
                      : "No verified role assigned"
                }
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  height: "32px",
                  padding: "0 11px",
                  fontSize: "11.5px",
                  fontWeight: 700,
                  borderRadius: "7px",
                  background: isLoading && !currentRole ? "#ffffff" : currentRole ? "#ffffff" : "#fee2e2",
                  color: isLoading && !currentRole ? "#475569" : currentRole ? "#0f172a" : "#991b1b",
                  border: isLoading && !currentRole ? "1.5px solid #cbd5e1" : currentRole ? "1.5px solid #cbd5e1" : "1.5px solid #fca5a5",
                  whiteSpace: "nowrap",
                }}
              >
                <ShieldCheck size={13} color={isLoading && !currentRole ? "#64748b" : currentRole ? "#0176d3" : "#991b1b"} />
                {isLoading && !currentRole ? "Verifying..." : formatRoleLabel(currentRole)}
              </span>
            </div>

            {!user && (
              <NavLink
                to="/login"
                style={{
                  background: "transparent",
                  border: 0,
                  fontSize: "12px",
                  color: "#0176d3",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "5px 10px",
                  borderRadius: "6px",
                  textDecoration: "none",
                }}
              >
                <LogIn size={14} />
                Sign In
              </NavLink>
            )}

            <button
              type="button"
              className="avatar small"
              onClick={() => user && openChangePasswordModal()}
              title={user ? `${profile?.full_name || user.email} — Click to Change Password` : undefined}
              style={{ border: 0, cursor: user ? "pointer" : "default" }}
            >
              {userInitial}
            </button>
          </div>
        </header>

        <div className="content">
          {user && !isLoading && !currentRole && (
            <div
              style={{
                padding: "14px 18px",
                marginBottom: "16px",
                background: "#fef2f2",
                border: "1px solid #fecaca",
                borderRadius: "8px",
                color: "#991b1b",
                fontSize: "13px",
              }}
            >
              <b>Protected Access Denied:</b> {error || "Your user profile is missing, inactive, or cannot be verified in the database. Protected workshop access is restricted."}
            </div>
          )}

          <Outlet />
        </div>

        {/* Mobile Fixed Bottom Navigation Bar */}
        <nav className="mobile-bottom-bar" aria-label="Mobile Navigation">
          <NavLink
            to="/"
            end
            className={({ isActive }) => (isActive ? "mobile-nav-item active" : "mobile-nav-item")}
            onClick={() => setOpen(false)}
          >
            <LayoutDashboard size={19} />
            <span>Home</span>
          </NavLink>

          <NavLink
            to="/jobs"
            className={({ isActive }) => (isActive ? "mobile-nav-item active" : "mobile-nav-item")}
            onClick={() => setOpen(false)}
          >
            <ClipboardList size={19} />
            <span>Jobs</span>
          </NavLink>

          <NavLink
            to="/devices"
            className={({ isActive }) => (isActive ? "mobile-nav-item active" : "mobile-nav-item")}
            onClick={() => setOpen(false)}
          >
            <Smartphone size={19} />
            <span>Phones</span>
          </NavLink>

          <NavLink
            to="/parts"
            className={({ isActive }) => (isActive ? "mobile-nav-item active" : "mobile-nav-item")}
            onClick={() => setOpen(false)}
          >
            <Wrench size={19} />
            <span>Parts</span>
          </NavLink>

          {/* Hamburger Menu Button - Placed at bottom for easy thumb access */}
          <button
            type="button"
            className="mobile-nav-item mobile-hamburger-btn"
            onClick={() => setOpen(true)}
            aria-label="Open Full Navigation Menu"
          >
            <Menu size={20} />
            <span>Menu</span>
          </button>
        </nav>
      </main>
      {pwdModalOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.55)",
            display: "grid",
            placeItems: "center",
            zIndex: 1000,
            padding: 16,
          }}
          onClick={() => !pwdBusy && setPwdModalOpen(false)}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 400,
              background: "#ffffff",
              borderRadius: 14,
              border: "1px solid #e2e8f0",
              boxShadow: "0 20px 50px rgba(15, 23, 42, 0.22)",
              padding: 20,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <KeyRound size={18} color="#0176d3" />
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>Change Password</h3>
              </div>
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                disabled={pwdBusy}
                style={{ background: "transparent", border: 0, cursor: "pointer", padding: 4, color: "#64748b" }}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ fontSize: 12.5, color: "#475569", marginBottom: 14 }}>
              Account: <b>{user?.email || profile?.full_name}</b>
            </div>

            {pwdError && (
              <div
                style={{
                  padding: "9px 12px",
                  marginBottom: 12,
                  borderRadius: 8,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  color: "#991b1b",
                  fontSize: 12.5,
                }}
              >
                {pwdError}
              </div>
            )}

            {pwdSuccess && (
              <div
                style={{
                  padding: "9px 12px",
                  marginBottom: 12,
                  borderRadius: 8,
                  background: "#f0fdf4",
                  border: "1px solid #bbf7d0",
                  color: "#166534",
                  fontSize: 12.5,
                }}
              >
                {pwdSuccess}
              </div>
            )}

            <form onSubmit={handleChangePassword} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 5 }}>
                  New Password
                </label>
                <div style={{ position: "relative" }}>
                  <input
                    type={showNewPwd ? "text" : "password"}
                    required
                    minLength={6}
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    placeholder="Minimum 6 characters"
                    style={{
                      width: "100%",
                      padding: "8px 36px 8px 10px",
                      border: "1px solid #cbd5e1",
                      borderRadius: 8,
                      fontSize: 13,
                      boxSizing: "border-box",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd((v) => !v)}
                    style={{
                      position: "absolute",
                      right: 8,
                      top: "50%",
                      transform: "translateY(-50%)",
                      background: "transparent",
                      border: 0,
                      cursor: "pointer",
                      color: "#64748b",
                      padding: 2,
                    }}
                  >
                    {showNewPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#334155", marginBottom: 5 }}>
                  Confirm New Password
                </label>
                <input
                  type={showNewPwd ? "text" : "password"}
                  required
                  minLength={6}
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  placeholder="Re-enter new password"
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    border: "1px solid #cbd5e1",
                    borderRadius: 8,
                    fontSize: 13,
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className="btn outline"
                  onClick={() => setPwdModalOpen(false)}
                  disabled={pwdBusy}
                >
                  Close
                </button>
                <button type="submit" className="btn primary" disabled={pwdBusy || !newPwd || !confirmPwd}>
                  {pwdBusy ? "Updating..." : "Update Password"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
