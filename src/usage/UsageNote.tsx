import React, { useSyncExternalStore } from 'react';
import { usage } from './usage.ts';

/** Says what is counted, and lets anyone turn it off for their device. */
export const UsageNote: React.FC = () => {
  const isOn = useSyncExternalStore(usage.subscribe, usage.isOn);
  return (
    <span className="usage-note">
      {isOn
        ? 'This site counts how many devices use it, with a random ID. The count includes no names or location codes. '
        : 'This device is not counted. '}
      <button type="button" className="usage-note-btn" onClick={() => usage.setOn(!isOn)}>
        {isOn ? 'Don’t count this device' : 'Count it again'}
      </button>
    </span>
  );
};
