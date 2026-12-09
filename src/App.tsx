import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClientProvider } from "@tanstack/react-query";
import AppErrorBoundary from "@/components/AppErrorBoundary";
import { createAppQueryClient } from "@/lib/queryClient";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import { StaffSessionProvider } from "@/hooks/useStaffSession";
import Index from "./pages/Index";
import Book from "./pages/Book";
import BookingConfirmation from "./pages/BookingConfirmation";
import InvoicePayment from "./pages/InvoicePayment";
import PayInvoice from "./pages/PayInvoice";
import Auth from "./pages/Auth";
import SmsTerms from "./pages/SmsTerms";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import TermsOfUse from "./pages/TermsOfUse";
import ScheduleTour from "./pages/ScheduleTour";
import PlanningKit from "./pages/PlanningKit";
import StripeConnectCallback from "./pages/StripeConnectCallback";
import { lazy, Suspense } from "react";

const VirtualTour = lazy(() => import("./pages/VirtualTour"));
import NotFound from "./pages/NotFound";
import AccessCode from "./pages/AccessCode";
import ProductionSchedule from "./pages/ProductionSchedule";
import Unsubscribe from "./pages/Unsubscribe";
import AdminLayout from "./components/admin/AdminLayout";
import ProtectedRoute from "./components/admin/ProtectedRoute";
import AdminDashboard from "./pages/admin/Dashboard";
import Pipeline from "./pages/admin/Pipeline";
import BookingsList from "./pages/admin/BookingsList";
import BookingDetail from "./pages/admin/BookingDetail";
import Schedule from "./pages/admin/Schedule";
import Staff from "./pages/admin/Staff";
import RevenueReports from "./pages/admin/RevenueReports";
import PayrollReports from "./pages/admin/PayrollReports";
import Cleaning from "./pages/admin/Cleaning";
import Inventory from "./pages/admin/Inventory";
import Discounts from "./pages/admin/Discounts";
import Invoices from "./pages/admin/Invoices";
import Analytics from "./pages/admin/Analytics";
import Pricing from "./pages/admin/Pricing";
import PageContent from "./pages/admin/PageContent";
import DriverLicenses from "./pages/admin/DriverLicenses";
import Leases from "./pages/admin/Leases";
import LeaseDetail from "./pages/admin/LeaseDetail";
// Staff Dashboard imports
import StaffLayout from "./components/staff/StaffLayout";
import StaffProtectedRoute from "./components/staff/StaffProtectedRoute";
import StaffLogin from "./pages/staff/StaffLogin";
import AppEntry from "./pages/app/AppEntry";
import { NativeRouteGuard } from "./components/mobile/NativeRouteGuard";
import { NativePush } from "./components/mobile/NativePush";
import StaffBookingsList from "./pages/staff/StaffBookingsList";
import StaffBookingDetail from "./pages/staff/StaffBookingDetail";
import StaffSchedule from "./pages/staff/StaffSchedule";
import CleaningReportForm from "./pages/staff/CleaningReportForm";
import StaffInventory from "./pages/staff/StaffInventory";
import StaffStandaloneList from "./pages/staff/StaffStandaloneList";
import StandaloneCleaningReportForm from "./pages/staff/StandaloneCleaningReportForm";
import StaffPayments from "./pages/staff/StaffPayments";
import { TrackingRoot } from "@/components/tracking/TrackingRoot";
const queryClient = createAppQueryClient();

const App = () => (
  <AppErrorBoundary>
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <StaffSessionProvider>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            {/* Page views, Meta Pixel and the cookie banner. Must sit INSIDE
                the router (it reads the location) and outside <Routes> so it
                survives every navigation. It excludes /admin and /staff
                itself — see TrackingRoot. */}
            <TrackingRoot />
            <NativeRouteGuard />
            <NativePush />
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/book" element={<Book />} />
              <Route path="/booking-confirmation" element={<BookingConfirmation />} />
              <Route path="/invoice-paid" element={<InvoicePayment />} />
              <Route path="/invoice-cancelled" element={<InvoicePayment cancelled />} />
              <Route path="/pay/:invoiceNumber" element={<PayInvoice />} />
              <Route path="/auth" element={<Auth />} />
              <Route path="/app" element={<AppEntry />} />
              <Route path="/contact" element={<Navigate to={{ pathname: "/", hash: "#contact" }} replace />} />
              <Route path="/sms-terms" element={<SmsTerms />} />
              <Route path="/privacy-policy" element={<PrivacyPolicy />} />
              <Route path="/terms-of-use" element={<TermsOfUse />} />
              <Route path="/pricing" element={<Navigate to={{ pathname: "/", hash: "#pricing" }} replace />} />
              <Route path="/gallery" element={<Navigate to={{ pathname: "/", hash: "#gallery" }} replace />} />
              <Route
                path="/tour"
                element={
                  <Suspense fallback={<div className="fixed inset-0 bg-black" />}>
                    <VirtualTour />
                  </Suspense>
                }
              />
              <Route path="/schedule-tour" element={<ScheduleTour />} />
              <Route path="/planning-kit" element={<PlanningKit />} />
              <Route path="/stripe/connect/callback" element={<StripeConnectCallback />} />
              
              {/* Admin Routes - Protected */}
              <Route path="/admin" element={
                <ProtectedRoute>
                  <AdminLayout />
                </ProtectedRoute>
              }>
                <Route path="dashboard" element={<AdminDashboard />} />
                <Route path="pipeline" element={<Pipeline />} />
                <Route path="bookings" element={<BookingsList />} />
                <Route path="bookings/:id" element={<BookingDetail />} />
                <Route path="schedule" element={<Schedule />} />
                <Route path="staff" element={<Staff />} />
                <Route path="reports" element={<RevenueReports />} />
                <Route path="payroll" element={<PayrollReports />} />
                <Route path="cleaning" element={<Cleaning />} />
                <Route path="inventory" element={<Inventory />} />
                <Route path="discounts" element={<Discounts />} />
                <Route path="invoices" element={<Invoices />} />
                <Route path="leases" element={<Leases />} />
                <Route path="leases/:tenantId" element={<LeaseDetail />} />
                <Route path="analytics" element={<Analytics />} />
                <Route path="pricing" element={<Pricing />} />
                <Route path="page-content" element={<PageContent />} />
                <Route path="driver-licenses" element={<DriverLicenses />} />
              </Route>

              {/* Staff Routes */}
              <Route path="/staff/login" element={<StaffLogin />} />
              <Route path="/staff" element={
                <StaffProtectedRoute>
                  <StaffLayout />
                </StaffProtectedRoute>
              }>
                <Route index element={<StaffBookingsList />} />
                <Route path="bookings/:id" element={<StaffBookingDetail />} />
                <Route path="bookings/:id/cleaning-report" element={<CleaningReportForm />} />
                <Route path="schedule" element={<StaffSchedule />} />
                <Route path="inventory" element={<StaffInventory />} />
                <Route path="standalone" element={<StaffStandaloneList />} />
                <Route path="standalone/:assignmentId/cleaning-report" element={<StandaloneCleaningReportForm />} />
                <Route path="payments" element={<StaffPayments />} />
              </Route>

              {/* Public access code + post-event guest report (unified) */}
              <Route path="/accesscode" element={<AccessCode />} />
              <Route path="/production" element={<ProductionSchedule />} />
              <Route path="/unsubscribe" element={<Unsubscribe />} />
              
              
              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </BrowserRouter>
        </TooltipProvider>
      </StaffSessionProvider>
    </AuthProvider>
  </QueryClientProvider>
  </AppErrorBoundary>
);

export default App;
