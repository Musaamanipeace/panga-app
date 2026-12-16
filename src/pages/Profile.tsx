import { useNavigate } from "react-router-dom";
import AccountPanel from "../components/AccountPanel";
import { SectionShell } from "../components/skeleton";

export default function Profile() {
  const navigate = useNavigate();

  return (
    <div className="page profile-page">
      <SectionShell
        sectionName="Profile"
        showWorkspaceSwitcher={false}
        pageTitle="Profile"
        pageSubtitle="Your local identity, backups, and Google Drive sync"
        pageBackLabel="Back to Home"
        onPageBack={() => navigate("/home?tab=Home")}
      >
        <AccountPanel />
      </SectionShell>
    </div>
  );
}
