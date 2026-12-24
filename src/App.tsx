import { lazy, Suspense } from "react";
import { Loader2 } from "lucide-react";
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
// Not lazy: its HTML is already on screen, and a lazy chunk would flash the spinner over it.
import EventLanding from "./pages/EventLanding";
import { EVENT_PAGES } from "./lib/eventPages";
const Book = lazy(() => import("./pages/Book"));
const BookingConfirmation = lazy(() => import("./pages/BookingConfirmation"));
const InvoicePayment = lazy(() => import("./pages/InvoicePayment"));
const PayInvoice = lazy(() => import("./pages/PayInvoice"));
const LeaseRequest = lazy(() => import("./pages/LeaseRequest"));
const LesseeDashboard = lazy(() => import("./pages/LesseeDashboard"));
const Auth = lazy(() => import("./pages/Auth"));
const SmsTerms = lazy(() => import("./pages/SmsTerms"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsOfUse = lazy(() => import("./pages/TermsOfUse"));
const ScheduleTour = lazy(() => import("./pages/ScheduleTour"));
const PlanningKit = lazy(() => import("./pages/PlanningKit"));
const StripeConnectCallback = lazy(() => import("./pages/StripeConnectCallback"));

const VirtualTour = lazy(() => import("./pages/VirtualTour"));
const NotFound = lazy(() => import("./pages/NotFound"));
const AccessCode = lazy(() => import("./pages/AccessCode"));
const ProductionSchedule = lazy(() => import("./pages/ProductionSchedule"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));
const AdminLayout = lazy(() => import("./components/admin/AdminLayout"));
import ProtectedRoute from "./components/admin/ProtectedRoute";
const AdminDashboard = lazy(() => import("./pages/admin/Dashboard"));
const Pipeline = lazy(() => import("./pages/admin/Pipeline"));
const BookingsList = lazy(() => import("./pages/admin/BookingsList"));
const BookingDetail = lazy(() => import("./pages/admin/BookingDetail"));
const Schedule = lazy(() => import("./pages/admin/Schedule"));
const Staff = lazy(() => import("./pages/admin/Staff"));
const RevenueReports = lazy(() => import("./pages/admin/RevenueReports"));
const PayrollReports = lazy(() => import("./pages/admin/PayrollReports"));
const Cleaning = lazy(() => import("./pages/admin/Cleaning"));
const Inventory = lazy(() => import("./pages/admin/Inventory"));
const Discounts = lazy(() => import("./pages/admin/Discounts"));
const Invoices = lazy(() => import("./pages/admin/Invoices"));
const Analytics = lazy(() => import("./pages/admin/Analytics"));
const Pricing = lazy(() => import("./pages/admin/Pricing"));
const PageContent = lazy(() => import("./pages/admin/PageContent"));
const DriverLicenses = lazy(() => import("./pages/admin/DriverLicenses"));
const Leases = lazy(() => import("./pages/admin/Leases"));
const LeaseDetail = lazy(() => import("./pages/admin/LeaseDetail"));
// Staff Dashboard imports
const StaffLayout = lazy(() => import("./components/staff/StaffLayout"));
import StaffProtectedRoute from "./components/staff/StaffProtectedRoute";
const StaffLogin = lazy(() => import("./pages/staff/StaffLogin"));
const AppEntry = lazy(() => import("./pages/app/AppEntry"));
import { NativeRouteGuard } from "./components/mobile/NativeRouteGuard";
import { NativePush } from "./components/mobile/NativePush";
import { NativeAndroid } from "./components/mobile/NativeAndroid";
import { AccountCacheReset } from "./components/auth/AccountCacheReset";
const StaffBookingsList = lazy(() => import("./pages/staff/StaffBookingsList"));
const StaffBookingDetail = lazy(() => import("./pages/staff/StaffBookingDetail"));
const StaffSchedule = lazy(() => import("./pages/staff/StaffSchedule"));
const CleaningReportForm = lazy(() => import("./pages/staff/CleaningReportForm"));
const StaffInventory = lazy(() => import("./pages/staff/StaffInventory"));
const StaffStandaloneList = lazy(() => import("./pages/staff/StaffStandaloneList"));
const StandaloneCleaningReportForm = lazy(() => import("./pages/staff/StandaloneCleaningReportForm"));
const StaffPayments = lazy(() => import("./pages/staff/StaffPayments"));
import { TrackingRoot } from "@/components/tracking/TrackingRoot";
const queryClient = createAppQueryClient();

/** Shown while a lazy route's chunk downloads, so navigation never blanks the screen. */
const RouteLoading = () => (
  <div className="fixed inset-0 flex items-center justify-center" role="status" aria-label="Loading">
    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
  </div>
);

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
            <NativeAndroid />
            <AccountCacheReset />
            {/* Every route but the homepage loads on demand, so the public
                homepage no longer ships the admin and staff dashboards in its
                first bundle (mobile LCP was 9.2 s on 12/10, SEO 1dfqjx6yvnb). */}
            <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<Index />} />
              {EVENT_PAGES.map((page) => (
                <Route key={page.path} path={page.path} element={<EventLanding page={page} />} />
              ))}
              <Route path="/book" element={<Book />} />
              <Route path="/booking-confirmation" element={<BookingConfirmation />} />
              <Route path="/invoice-paid" element={<InvoicePayment />} />
              <Route path="/invoice-cancelled" element={<InvoicePayment cancelled />} />
              <Route path="/pay/:invoiceNumber" element={<PayInvoice />} />
              <Route path="/requests/:token" element={<LeaseRequest />} />
              <Route path="/social/:token" element={<LeaseRequest />} />
              <Route path="/lessee" element={<LesseeDashboard />} />
              <Route path="/lessee/login" element={<Navigate to="/lessee" replace />} />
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
            </Suspense>
          </BrowserRouter>
        </TooltipProvider>
      </StaffSessionProvider>
    </AuthProvider>
  </QueryClientProvider>
  </AppErrorBoundary>
);

export default App;
