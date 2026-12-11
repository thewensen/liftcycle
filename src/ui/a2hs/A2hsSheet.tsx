import { EllipsisVertical, Share, SquarePlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Sheet } from '../components';
import { canInstall, onInstallChange, promptInstall } from './install';
import type { A2hsPlatform } from './platform';

const Step = ({ n, icon, children }: { n: number; icon: ReactNode; children: ReactNode }) => (
  <li className="a2hs-step"><span className="a2hs-n" aria-hidden>{n}</span><span className="a2hs-ic" aria-hidden>{icon}</span><span>{children}</span></li>
);

function Steps({ platform }: { platform: A2hsPlatform }) {
  if (platform === 'ios-safari') return (
    <ol className="a2hs-steps">
      <Step n={1} icon={<Share size={22} />}>Tap the <b>Share</b> button (the square with an arrow) in Safari's toolbar.</Step>
      <Step n={2} icon={<SquarePlus size={22} />}>Scroll down and tap <b>Add to Home Screen</b>.</Step>
      <Step n={3} icon={<span className="a2hs-add">Add</span>}>Tap <b>Add</b> in the top corner.</Step>
    </ol>
  );
  if (platform === 'ios-other') return (
    <ol className="a2hs-steps">
      <Step n={1} icon={<Share size={22} />}>Tap the <b>Share</b> button, or the <b>menu</b> (three dots) in this browser.</Step>
      <Step n={2} icon={<SquarePlus size={22} />}>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</Step>
      <li className="a2hs-step a2hs-alt">Can't see it? Open this page in <b>Safari</b> and follow the steps there.</li>
    </ol>
  );
  if (platform === 'android-chrome' || platform === 'android-other') return (
    <ol className="a2hs-steps">
      <Step n={1} icon={<EllipsisVertical size={22} />}>Tap the <b>menu</b> (three dots) in your browser.</Step>
      <Step n={2} icon={<SquarePlus size={22} />}>Tap <b>Add to Home screen</b> or <b>Install app</b>.</Step>
      <Step n={3} icon={<span className="a2hs-add">Add</span>}>Confirm, and LiftCycle appears with your other apps.</Step>
    </ol>
  );
  return null;
}

/** Friendly "add to Home Screen" bottom sheet. `onNotNow` and `onNever` are only given for the automatic pop-up. */
export function A2hsSheet({ platform, onClose, onNotNow, onNever }: { platform: A2hsPlatform; onClose: () => void; onNotNow?: () => void; onNever?: () => void }) {
  const [installable, setInstallable] = useState(canInstall());
  useEffect(() => onInstallChange(() => setInstallable(canInstall())), []);
  const ios = platform === 'ios-safari' || platform === 'ios-other';
  const auto = !!onNotNow;
  const install = async () => { if (await promptInstall()) onClose(); else setInstallable(canInstall()); };

  const actions = (
    <>
      {installable && <Button variant="primary" block onClick={install}>Install</Button>}
      {auto ? (
        <>
          <Button block onClick={onNotNow}>Not now</Button>
          <Button variant="ghost" block onClick={onNever}>Don't show again</Button>
        </>
      ) : <Button variant={installable ? 'secondary' : 'primary'} block onClick={onClose}>Done</Button>}
    </>
  );

  return (
    <Sheet title="Add LiftCycle to your Home Screen" onClose={auto ? onNotNow! : onClose} actions={actions} hideCancel>
      {platform === 'standalone' && <p className="muted">You're already using LiftCycle from your Home Screen. Nothing more to do.</p>}
      {platform === 'desktop' && <p className="muted">LiftCycle is made for your phone. Open it in your phone's browser and add it to the Home Screen from there. On desktop Chrome or Edge you can also use the install icon in the address bar.</p>}
      {platform !== 'standalone' && platform !== 'desktop' && (
        <>
          <p className="muted">Opens full screen, works offline, and keeps your training on your phone.</p>
          {installable ? <p className="muted">Tap Install and you're done. Or add it by hand:</p> : null}
          <Steps platform={platform} />
          <p className="a2hs-note" role="note">
            {ios
              ? "Heads up: your training is saved in the browser where you started it. On iPhone and iPad the Home Screen app keeps its own separate storage, so if you've already trained in Safari it may open empty."
              : 'Your training is saved in the browser where you started it. If the installed app opens empty, restore a backup.'}
          </p>
          <p className="a2hs-note">Back up first (Settings → Backup and data), then restore it in the installed app.</p>
        </>
      )}
    </Sheet>
  );
}
