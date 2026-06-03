import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./App.css";
import { AuthProvider } from "./auth/AuthProvider";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { HomePage } from "./pages/HomePage";
import { LanderPage } from "./pages/LanderPage";
import { TrashPage } from "./pages/TrashPage";
import { LoginPage } from "./pages/LoginPage";
import { DocxEditorPage } from "./pages/DocxEditorPage";
import { DocumentReportPage } from "./pages/DocumentReportPage";
import { AdminPage } from "./pages/AdminPage";
import { SettingsIntegrationsPage } from "./pages/SettingsIntegrationsPage";
import { SettingsAutofillPage } from "./pages/SettingsAutofillPage";
import { ShareLinkPage } from "./pages/ShareLinkPage";

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/dashboard" element={<LanderPage />} />
          <Route
            path="/dashboard/trash"
            element={
              <ProtectedRoute>
                <TrashPage />
              </ProtectedRoute>
            }
          />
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
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
