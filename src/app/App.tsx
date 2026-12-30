import React from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import Layout from "@/app/Layout";
import Dashboard from "@/features/dashboard/Dashboard";
import DevicesPage from "@/features/inventory/DevicesPage";
import ShipmentsPage from "@/features/inventory/ShipmentsPage";
import JobCardsPage from "@/features/repairs/JobCardsPage";
import SparePartsPage from "@/features/inventory/SparePartsPage";
import QualityControlPage from "@/features/repairs/QualityControlPage";
import ReportsPage from "@/features/dashboard/ReportsPage";
import StaffPage from "@/features/staff/StaffPage";
import GoodsReceiptFifoTest from "@/features/inventory/GoodsReceiptFifoTest";
import CustomerPhonesPage from "@/features/customers/CustomerPhonesPage";
import SuppliersPurchasesPage from "@/features/inventory/SuppliersPurchasesPage";
import HandoversPage from "@/features/handovers/HandoversPage";
import LoginPage from "@/features/staff/LoginPage";
import MobileBackGuard from "@/app/MobileBackGuard";
import { isSupabaseConfigured } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="login-root" style={{ display: "grid", placeItems: "center", minHeight: "100vh" }}>
        <div style={{ textAlign: "center" }}>
          <div className="spinner-sm" style={{ width: 36, height: 36, borderWidth: 3, borderColor: "rgba(1, 118, 211, 0.2)", borderTopColor: "#0176d3", margin: "0 auto 14px" }} />
          <div style={{ color: "#0f172a", fontSize: "14px", fontWeight: 700 }}>Phone Hub Mobile Repair Workshop</div>
          <div style={{ color: "#64748b", fontSize: "12px", marginTop: 4 }}>Checking secure workshop session...</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <>
      <MobileBackGuard />
      <Routes>
        {/* Dedicated Standalone Full-Screen Login Routes */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signin" element={<LoginPage />} />

        {/* Protected Dashboard Layout Routes - Redirects to /login if unauthenticated */}
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          {/* Main Operational Dashboard */}
          <Route index element={<Dashboard />} />

          {/* 1. Devices & 360° Lifecycle (includes Barcode Sticker Print) */}
          <Route path="devices" element={<DevicesPage />} />

          {/* Legacy /labels route redirects into Phone & Warehouse */}
          <Route path="labels" element={<Navigate to="/devices" replace />} />

          {/* 1b. Customer Phones (Module M11) */}
          <Route path="customers" element={<CustomerPhonesPage />} />

          {/* 2. Shipments & Consignment Lots */}
          <Route path="shipments" element={<ShipmentsPage />} />

          {/* 3. Intake Inspections merged into QC 1 (After Load) */}
          <Route path="inspections" element={<Navigate to="/qc?stage=qc1" replace />} />

          {/* 4. Repair Job Cards & Work Allocation */}
          <Route path="jobs" element={<JobCardsPage />} />

          {/* 5. Spare Parts Catalogue & FIFO Stock */}
          <Route path="parts" element={<SparePartsPage />} />

          {/* 6b. Suppliers & Purchases (Module M14) */}
          <Route path="suppliers" element={<SuppliersPurchasesPage />} />

          {/* 7. Quality Control & Release Gate */}
          <Route path="qc" element={<QualityControlPage />} />

          {/* 7b. Handover & OTP (Module M7) */}
          <Route path="handovers" element={<HandoversPage />} />

          {/* 8. Operations & Valuation Reports */}
          <Route path="reports" element={<ReportsPage />} />

          {/* 9. Workshop Staff & Technicians */}
          <Route path="staff" element={<StaffPage />} />

          {/* 7. Goods Receipt FIFO Suite */}
          <Route path="goods-receipts" element={<GoodsReceiptFifoTest />} />
          <Route path="fifo-test" element={<GoodsReceiptFifoTest />} />
          <Route path="goods-receipt-fifo" element={<GoodsReceiptFifoTest />} />

          {/* General Settings */}
          <Route path="settings" element={<StaffPage />} />
        </Route>

        {/* Fallback unknown routes */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      {!isSupabaseConfigured && (
        <div className="setup-banner">
          <b>Demo setup:</b> Supabase is not configured. Add your project URL and anon key in{" "}
          <code>.env</code>, then run the SQL migration.
        </div>
      )}
    </>
  );
}
