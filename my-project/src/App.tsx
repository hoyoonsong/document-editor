import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./App.css";
import { AuthProvider } from "./auth/AuthProvider";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { isAdminHost } from "./lib/padderHosts";
import { HomePage } from "./pages/HomePage";
import { LanderPage } from "./pages/LanderPage";
import { TrashPage } from "./pages/TrashPage";
import { LoginPage } from "./pages/LoginPage";
import { DocxEditorPage } from "./pages/DocxEditorPage";
import { DocumentReportPage } from "./pages/DocumentReportPage";
import { AdminPage } from "./pages/AdminPage";
import { SuperAdminPage } from "./pages/SuperAdminPage";
import { SettingsIntegrationsPage } from "./pages/SettingsIntegrationsPage";
import { SettingsAutofillPage } from "./pages/SettingsAutofillPage";
import { SettingsSavedDetailsPage } from "./pages/SettingsSavedDetailsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SchoolSetupPage } from "./pages/SchoolSetupPage";
import { PricingPage } from "./pages/PricingPage";
import { OrganizationsPage } from "./pages/OrganizationsPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { SupportPage } from "./pages/SupportPage";
import { ShareLinkPage } from "./pages/ShareLinkPage";
import { SeoHead } from "./seo/SeoHead";

function adminHostActive() {
  return typeof window !== "undefined" && isAdminHost(window.location.hostname);
}

function App() {
  const onAdminHost = adminHostActive();

  return (
    <BrowserRouter>
      <SeoHead />
      <AuthProvider>
        <Routes>
          {onAdminHost ? (
            <>
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/"
                element={
                  <ProtectedRoute adminOnly>
                    <AdminPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute adminOnly>
                    <AdminPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/superadmin"
                element={
                  <ProtectedRoute superadminOnly>
                    <SuperAdminPage />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          ) : (
            <>
              <Route path="/" element={<HomePage />} />
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/organizations" element={<OrganizationsPage />} />
              <Route path="/privacy" element={<PrivacyPage />} />
              <Route path="/support" element={<SupportPage />} />
              <Route path="/dashboard" element={<LanderPage />} />
              <Route
                path="/dashboard/trash"
                element={
                  <ProtectedRoute>
                    <TrashPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/schools"
                element={<Navigate to="/admin" replace />}
              />
              <Route path="/schools/setup" element={<SchoolSetupPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/d/:shareCode" element={<ShareLinkPage />} />
              <Route
                path="/document/:documentId"
                element={
                  <ProtectedRoute>
                    <DocxEditorPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/document/:documentId/report"
                element={
                  <ProtectedRoute>
                    <DocumentReportPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/settings"
                element={
                  <ProtectedRoute>
                    <SettingsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/settings/saved-details"
                element={
                  <ProtectedRoute>
                    <SettingsSavedDetailsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/settings/autofill"
                element={
                  <ProtectedRoute>
                    <SettingsAutofillPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/settings/integrations"
                element={
                  <ProtectedRoute>
                    <SettingsIntegrationsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute adminOnly>
                    <AdminPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/superadmin"
                element={
                  <ProtectedRoute superadminOnly>
                    <SuperAdminPage />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </>
          )}
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
