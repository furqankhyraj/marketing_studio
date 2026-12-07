// Approvals: everything waiting for a yes, in one place. Posts can also be swiped one by one on /approve.
import { Link } from "react-router";
import { Heart, Layers } from "lucide-react";
import { Button, PageHeader } from "../components/ui";
import { ApprovalsInbox } from "../components/ApprovalsInbox";
import { notifyApprovalsChanged } from "../state/approvals";
import { isOwner, useMe } from "../state/me";

export default function ApprovalsPage() {
  const owner = isOwner(useMe());
  return (
    <div>
      <PageHeader
        icon={<Heart className="size-5" />}
        title="Approvals"
        subtitle={`Posts, LinkedIn and Pinterest from your brands${owner ? ", plus plans, emails and e-books" : ""}. Nothing is sent or posted until you approve it.`}
        actions={<Link to="/approve"><Button size="sm" className="whitespace-nowrap" icon={<Layers className="size-4" />}>Swipe through posts</Button></Link>}
      />
      <ApprovalsInbox onChange={notifyApprovalsChanged} />
    </div>
  );
}
