import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router";
import { Layout } from "./components/Layout";
import { EmptyState, Button } from "./components/ui";
import { BrandProvider } from "./state/brand";
import { ToastProvider } from "./state/toast";
import Home from "./pages/Home";
import BrandBrainPage from "./pages/BrandBrain";
import AuditPage from "./pages/Audit";
import PlanPage from "./pages/Plan";
import EtsyPage from "./pages/EtsyPage";
import PinterestPage from "./pages/PinterestPage";
import VideoChannelsPage from "./pages/VideoChannelsPage";
import ResearchPage from "./pages/Research";
import FormatLabPage from "./pages/FormatLab";
import ApprovePage from "./pages/Approve";
import ApprovalsPage from "./pages/Approvals";
import LibraryPage from "./pages/Library";
import CalendarPage from "./pages/Calendar";
import StylesPage from "./pages/Styles";
import AutomationsPage from "./pages/Automations";
import InstagramPage from "./pages/InstagramPage";
import MetaAdsPage from "./pages/MetaAdsPage";
import LinkedInPage from "./pages/LinkedInPage";
import WhatsAppPage from "./pages/WhatsAppPage"; // chats on the brand's WhatsApp number
import SettingsPage from "./pages/SettingsPage";
import BrandSettingsPage from "./pages/BrandSettings";
import UseInClaude from "./pages/UseInClaude";
import CompanyPage from "./pages/Company"; // work board, agent team, approvals
import AssistantPage from "./pages/Assistant";
import AutopilotPage from "./pages/Autopilot";
import ClipsPage from "./pages/Clips"; // long video → short clips
import LongVideosPage from "./pages/LongVideosPage"; // long YouTube videos made of 16:9 chapters
import { Compass } from "lucide-react";

/** The inbox used to live under Company: old links (emails, bookmarks) land on the same item. */
function ToApprovals() {
  return <Navigate replace to={`/approvals${useLocation().search}`} />;
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <BrandProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="new" element={<Home />} />
              <Route path="brands/:id" element={<BrandBrainPage />} />
              <Route path="brain" element={<BrandBrainPage />} />
              <Route path="audit" element={<AuditPage />} />
              <Route path="plan" element={<PlanPage />} />
              <Route path="autopilot" element={<AutopilotPage />} />
              <Route path="clips" element={<ClipsPage />} />
              <Route path="long-videos" element={<LongVideosPage />} />
              <Route path="etsy" element={<EtsyPage />} />
              <Route path="pinterest" element={<PinterestPage />} />
              <Route path="research" element={<ResearchPage />} />
              <Route path="formats" element={<FormatLabPage />} />
              <Route path="company/approvals" element={<ToApprovals />} />
              <Route path="company/:tab?" element={<CompanyPage />} />
              <Route path="approvals" element={<ApprovalsPage />} />
              <Route path="approve" element={<ApprovePage />} />
              <Route path="library" element={<LibraryPage />} />
              <Route path="calendar" element={<CalendarPage />} />
              <Route path="styles" element={<StylesPage />} />
              <Route path="automations" element={<AutomationsPage />} />
              <Route path="instagram" element={<InstagramPage />} />
              <Route path="channels" element={<VideoChannelsPage />} />
              <Route path="ads" element={<MetaAdsPage />} />
              <Route path="linkedin" element={<LinkedInPage />} />
              <Route path="whatsapp" element={<WhatsAppPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="brand-settings" element={<BrandSettingsPage />} />
              <Route path="claude" element={<UseInClaude />} />
              <Route path="assistant" element={<AssistantPage />} />
              <Route
                path="*"
                element={
                  <EmptyState icon={<Compass className="size-6" />} title="Page not found" action={<Link to="/"><Button variant="primary">Go home</Button></Link>}>
                    That page doesn't exist.
                  </EmptyState>
                }
              />
            </Route>
          </Routes>
        </BrandProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
