import React, { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ShieldCheck,
  AlertCircle,
  LogIn,
  CheckCircle2,
  Wrench,
  Smartphone,
  Layers,
  ArrowRight,
  Sparkles,
  Cpu,
  Shield,
  Activity,
  UserCheck,
  KeyRound,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";

export default function LoginPage() {
  const navigate = useNavigate();
  const { user, profile, role, signIn, signOut } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [forgotMode, setForgotMode] = useState(false);
  const [resetSentMsg, setResetSentMsg] = useState<string | null>(null);
  const [isRecoveryMode, setIsRecoveryMode] = useState(() => {
    try {
      return (
        window.location.hash.includes("type=recovery") ||
        window.location.search.includes("type=recovery")
      );
    } catch {
      return false;
    }
  });
  const [newRecoveryPwd, setNewRecoveryPwd] = useState("");
  const [confirmRecoveryPwd, setConfirmRecoveryPwd] = useState("");
  const [recoveryDoneMsg, setRecoveryDoneMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsRecoveryMode(true);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function handleSendResetEmail(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setResetSentMsg(null);
    if (!email.trim()) {
      setErrorMsg("Apna registered staff email enter karein.");
      return;
    }
    if (!supabase) {
      setErrorMsg("Supabase configured nahi hai.");
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/login?type=recovery`,
      });
      if (error) throw error;
      setResetSentMsg(
        `Password reset link "${email.trim()}" par bhej diya gaya hai. Apna inbox/spam check karein.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Reset email bhejne me error aaya.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSetRecoveryPassword(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setRecoveryDoneMsg(null);
    if (newRecoveryPwd.length < 6) {
      setErrorMsg("Password kam se kam 6 characters ka hona chahiye.");
      return;
    }
    if (newRecoveryPwd !== confirmRecoveryPwd) {
      setErrorMsg("Dono passwords match nahi kar rahe.");
      return;
    }
    if (!supabase) return;
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newRecoveryPwd });
      if (error) throw error;
      setRecoveryDoneMsg("Naya password successfully set ho gaya! Ab aap dashboard khol sakte hain.");
      setIsRecoveryMode(false);
      setNewRecoveryPwd("");
      setConfirmRecoveryPwd("");
    } catch (err: any) {
      setErrorMsg(err?.message || "Password update karne me error aaya.");
    } finally {
      setLoading(false);
    }
  }

  // Quick Demo Account Auto-Fill & Direct Sign-In
  async function handleQuickSignIn(demoEmail: string, demoPass: string) {
    setEmail(demoEmail);
    setPassword(demoPass);
    setErrorMsg(null);
    setLoading(true);

    try {
      await signIn(demoEmail.trim(), demoPass);
      navigate("/");
    } catch (err: any) {
      console.error("Quick sign-in error:", err);
      setErrorMsg(err?.message || "Sign in failed. Please verify credentials.");
    } finally {
      setLoading(false);
    }
  }

  function fillDemoAccount(demoEmail: string, demoPass: string) {
    setEmail(demoEmail);
    setPassword(demoPass);
    setErrorMsg(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);

    try {
      await signIn(email.trim(), password);
      navigate("/");
    } catch (err: any) {
      console.error("Login error:", err);
      const msg = err?.message || "";
      if (msg.toLowerCase().includes("invalid login credentials")) {
        setErrorMsg("Invalid email or password. Please verify your credentials.");
      } else if (msg.toLowerCase().includes("email not confirmed")) {
        setErrorMsg("Account email is not verified yet in Supabase Auth.");
      } else {
        setErrorMsg(err?.message || "Sign in failed. Please check your credentials.");
      }
    } finally {
      setLoading(false);
    }
  }

  // Password Recovery View (when opened from email reset link)
  if (isRecoveryMode) {
    return (
      <div className="login-root">
        <div className="login-active-card">
          <div className="active-badge-wrap">
            <div className="active-avatar">
              <KeyRound size={24} />
            </div>
          </div>
          <span className="active-role-tag">PASSWORD RECOVERY</span>
          <h2 className="active-title">Set New Password</h2>
          <p className="active-sub">
            Apne account <b>{user?.email || email}</b> ke liye naya password enter karein.
          </p>

          {errorMsg && (
            <div className="login-error-alert" role="alert" style={{ marginBottom: 12, textAlign: "left" }}>
              <AlertCircle size={18} className="alert-icon" />
              <div className="alert-body">{errorMsg}</div>
            </div>
          )}

          <form onSubmit={handleSetRecoveryPassword} className="login-form" style={{ textAlign: "left" }}>
            <div className="form-field-group">
              <label className="field-label">New Password</label>
              <div className="field-input-wrap">
                <Lock size={16} className="field-icon" />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Minimum 6 characters"
                  value={newRecoveryPwd}
                  onChange={(e) => setNewRecoveryPwd(e.target.value)}
                  className="field-input"
                />
              </div>
            </div>
            <div className="form-field-group">
              <label className="field-label">Confirm New Password</label>
              <div className="field-input-wrap">
                <Lock size={16} className="field-icon" />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Re-enter new password"
                  value={confirmRecoveryPwd}
                  onChange={(e) => setConfirmRecoveryPwd(e.target.value)}
                  className="field-input"
                />
              </div>
            </div>
            <button type="submit" disabled={loading} className="login-submit-btn">
              {loading ? "Updating..." : "Save New Password"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Active Session View (If user is already signed in)
  if (user) {
    const roleLabel = role ? role.replace("_", " ").toUpperCase() : "VERIFIED STAFF";
    const initial = (profile?.full_name || user.email || "U").charAt(0).toUpperCase();

    return (
      <div className="login-root">
        <div className="login-active-card">
          <div className="active-badge-wrap">
            <div className="active-avatar">{initial}</div>
            <div className="active-status-dot" />
          </div>

          <span className="active-role-tag">{roleLabel}</span>
          <h2 className="active-title">Welcome Back, {profile?.full_name || "Workshop Member"}</h2>
          <p className="active-sub">
            You are securely authenticated as <b>{user.email}</b>.
          </p>

          <div className="active-info-box">
            <div className="active-info-row">
              <span className="info-label">Active Workshop</span>
              <span className="info-val">Phone Hub Mobile Repair & Refurbishment</span>
            </div>
            <div className="active-info-row">
              <span className="info-label">Security Protocol</span>
              <span className="info-val text-green">
                <ShieldCheck size={14} /> Supabase RLS Session Active
              </span>
            </div>
          </div>

          <div className="active-actions">
            <Link to="/" className="active-dash-btn">
              <span>Open Workshop Workbench</span>
              <ArrowRight size={17} />
            </Link>
            <button type="button" className="active-signout-btn" onClick={() => signOut()}>
              Sign Out & Switch Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="login-root">
      {/* LEFT COLUMN: HERO SHOWCASE (Desktop) */}
      <div className="login-hero-panel">
        <div className="hero-glow-1" />
        <div className="hero-glow-2" />

        <div className="hero-content">
          {/* Brand Header */}
          <div className="hero-brand">
            <div className="hero-logo-icon">PH</div>
            <div>
              <div className="hero-logo-title">Phone Hub</div>
              <div className="hero-logo-sub">Mobile Repair Workshop OS</div>
            </div>
          </div>

          {/* Value Proposition */}
          <div className="hero-headline-wrap">
            <h1 className="hero-heading">
              Phone Hub Repair &amp; Stock Management
            </h1>
            <p className="hero-desc">
              Load phones, run QC defect checks, assign technicians, and track every handover with Email OTP.
            </p>
          </div>

          {/* Key Feature Highlights */}
          <div className="hero-features-list">
            <div className="hero-feature-item">
              <div className="feature-icon-box">
                <Smartphone size={18} />
              </div>
              <div>
                <div className="feature-item-title">Phone Intake &amp; Barcode Stickers</div>
                <div className="feature-item-desc">
                  Track every handset by IMEI, status, repair history, and barcode label.
                </div>
              </div>
            </div>

            <div className="hero-feature-item">
              <div className="feature-icon-box">
                <Layers size={18} />
              </div>
              <div>
                <div className="feature-item-title">Spare Parts Stock &amp; Repair Costing</div>
                <div className="feature-item-desc">
                  Manage spare parts stock, repair job cards, and low-stock alerts.
                </div>
              </div>
            </div>

            <div className="hero-feature-item">
              <div className="feature-icon-box">
                <Cpu size={18} />
              </div>
              <div>
                <div className="feature-item-title">2-Stage QC &amp; Email OTP Handover</div>
                <div className="feature-item-desc">
                  Fast defect checkboxes after load &amp; repair, plus OTP-verified handovers.
                </div>
              </div>
            </div>
          </div>

          {/* Trust Footer */}
          <div className="hero-footer">
            <div className="hero-stat-pill">
              <Activity size={13} className="text-cyan" />
              <span>Role-Based Workshop Access</span>
            </div>
            <div className="hero-stat-pill">
              <ShieldCheck size={13} className="text-green" />
              <span>Email OTP Verified Handovers</span>
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: LOGIN FORM */}
      <div className="login-form-panel">
        <div className="login-form-container">
          {/* Mobile-Only Header */}
          <div className="login-mobile-header">
            <div className="hero-logo-icon small">PH</div>
            <div>
              <div className="mobile-brand-name">Phone Hub Repair Workshop</div>
              <div className="mobile-brand-desc">Staff Authentication Portal</div>
            </div>
          </div>

          {/* Form Header */}
          <div className="login-header-text">
            <h2 className="login-title">
              {forgotMode ? "Reset your password" : "Sign in to your account"}
            </h2>
            <p className="login-subtitle">
              {forgotMode
                ? "Enter your registered staff email to receive a password reset link."
                : "Enter your registered staff email and password."}
            </p>
          </div>

          {recoveryDoneMsg && (
            <div
              style={{
                padding: "10px 14px",
                marginBottom: 14,
                borderRadius: 10,
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                color: "#166534",
                fontSize: 13,
              }}
            >
              {recoveryDoneMsg}
            </div>
          )}

          {resetSentMsg && (
            <div
              style={{
                padding: "10px 14px",
                marginBottom: 14,
                borderRadius: 10,
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                color: "#166534",
                fontSize: 13,
              }}
            >
              {resetSentMsg}
            </div>
          )}

          {/* Error Alert Box */}
          {errorMsg && (
            <div className="login-error-alert" role="alert">
              <AlertCircle size={18} className="alert-icon" />
              <div>
                <div className="alert-title">Authentication Failed</div>
                <div className="alert-body">{errorMsg}</div>
              </div>
            </div>
          )}

          {forgotMode ? (
            <form onSubmit={handleSendResetEmail} className="login-form">
              <div className="form-field-group">
                <label htmlFor="reset-email" className="field-label">
                  Registered Staff Email <span className="req">*</span>
                </label>
                <div className="field-input-wrap">
                  <Mail size={16} className="field-icon" />
                  <input
                    id="reset-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="e.g. staff@phonehubrepair.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="field-input"
                  />
                </div>
              </div>

              <button type="submit" disabled={loading || !email.trim()} className="login-submit-btn">
                {loading ? "Sending Reset Link..." : "Send Password Reset Link"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setForgotMode(false);
                  setErrorMsg(null);
                  setResetSentMsg(null);
                }}
                style={{
                  background: "transparent",
                  border: 0,
                  color: "#0176d3",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  marginTop: 6,
                  textAlign: "center",
                }}
              >
                ← Back to Sign In
              </button>
            </form>
          ) : (
          /* Authentication Form */
          <form onSubmit={handleSubmit} className="login-form">
            <div className="form-field-group">
              <label htmlFor="staff-email" className="field-label">
                Staff Email Address <span className="req">*</span>
              </label>
              <div className="field-input-wrap">
                <Mail size={16} className="field-icon" />
                <input
                  id="staff-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="e.g. phone@gmail.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="field-input"
                />
              </div>
            </div>

            <div className="form-field-group">
              <div className="password-label-row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <label htmlFor="staff-password" className="field-label">
                  Account Password <span className="req">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(true);
                    setErrorMsg(null);
                    setResetSentMsg(null);
                  }}
                  style={{
                    background: "transparent",
                    border: 0,
                    color: "#0176d3",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  Forgot password?
                </button>
              </div>
              <div className="field-input-wrap">
                <Lock size={16} className="field-icon" />
                <input
                  id="staff-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  placeholder="Enter your account password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="field-input"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="password-toggle-btn"
                  title={showPassword ? "Hide password" : "Show password"}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading || !email.trim() || !password}
              className="login-submit-btn"
            >
              {loading ? (
                <>
                  <div className="spinner-sm" />
                  <span>Verifying Credentials...</span>
                </>
              ) : (
                <>
                  <LogIn size={18} />
                  <span>Sign In</span>
                  <ArrowRight size={17} className="btn-arrow" />
                </>
              )}
            </button>
          </form>
          )}
        </div>
      </div>
    </div>
  );
}
