import { Card } from '../components';

/** Draft privacy information. A lawyer must review it before any public launch. */
export function PrivacyContent({ accounts }: { accounts: boolean }) {
  return (
    <>
      <Card className="stack">
        <h3>The short version</h3>
        <p className="muted">LiftCycle is local-only by default. {accounts
          ? 'An account is optional. If you sign in, your training is saved to your account, and this phone keeps a copy so the app works offline. If you never sign in, nothing leaves this phone.'
          : 'This version has no accounts and no servers. Your training stays on this phone.'}</p>
      </Card>
      <Card className="stack mt12">
        <h3>What is stored, and where</h3>
        <ul className="plain-list muted">
          <li><b>On this phone:</b> your plan, workouts, runs and settings, in your browser's storage. Backups are files you keep.</li>
          {accounts && <li><b>On our server, if you sign in:</b> your email address and your password (stored scrambled, not readable).</li>}
          {accounts && <li><b>Also on the server, if you sign in:</b> your training data, in your account: your profile (including your bodyweight and comparison group, if you give them) and goals, your plans, every logged workout and set (loads, reps, notes and pain flags), your cardio sessions and plans, your lift records, your plan reviews, and your settings (units, rest times and similar). Theme, sound and run cue settings stay on each device.</li>}
          {accounts && <li><b>Who can see it:</b> only you, signed in to your account. The person who runs the service can reach the database.</li>}
          <li><b>Hosting:</b> the app is served from GitHub Pages, which sees standard web request details such as your IP address.</li>
        </ul>
      </Card>
      <Card className="stack mt12">
        <h3>How to delete it</h3>
        <ul className="plain-list muted">
          {accounts && <li><b>Your account:</b> Settings, Account, Delete account. It removes your sign-in and the training data stored in your account on the server. If that fails, you'll see why, and nothing changes.</li>}
          <li><b>Your data on this phone:</b> signing out or deleting your account never deletes it. If someone signs in here with a different account, theirs replaces it, but only once yours is fully saved to your own account. You can clear it by clearing this site's data in your browser. Export a backup first if you want to keep it.</li>
        </ul>
      </Card>
      <Card className="stack mt12">
        <h3>Who handles it (processors)</h3>
        <ul className="plain-list muted">
          {accounts && <li><b>Supabase:</b> account sign-in and your synced training data, stored on a server in Sydney, Australia.</li>}
          <li><b>GitHub (Pages):</b> hosts the app files.</li>
          {accounts && <li><b>An email provider:</b> will be named here before public launch. Until then, reset emails only reach project team members.</li>}
        </ul>
      </Card>
      <Card className="stack mt12">
        <h3>Draft notice</h3>
        <p className="muted">This is a draft, not legal advice. A lawyer needs to review it before public launch.</p>
      </Card>
    </>
  );
}
