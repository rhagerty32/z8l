import {
  PREVIEW_LENGTHS,
  patchAppPrefs,
  useAppPrefs,
  type MessagePreviewLength,
} from "../appPrefs";
import { THREAD_QUOTE_STYLES, THREAD_WIDTHS } from "../threadDisplay";
import type { AppState } from "../store";
import { GeneralSection, PrefSwitch } from "./SettingsGeneral";
import { SettingsTeamSection } from "./SettingsTeam";

/** Settings › Reading: how an open thread looks, plus who sits on your side. */
export function SettingsReading({ state }: { state: AppState }) {
  const prefs = useAppPrefs();

  return (
    <div className="settings-general settings-reading">
      <header className="settings-header">
        <div>
          <h2>Reading</h2>
          <p>How an open thread looks, and who sits on your side of it.</p>
        </div>
      </header>
      <div className="settings-body settings-general-body">
        <GeneralSection
          kicker="Sender icons"
          note="When someone has no photo, their site icon is the picture. On, that icon fills the circle. Off, it sits in the middle."
          extra={
            <PrefSwitch
              label="Sender icons: fill circle"
              on={prefs.avatarMarkFill}
              onChange={(on) => patchAppPrefs({ avatarMarkFill: on })}
            />
          }
        />

        <GeneralSection
          kicker="Collapse repeated messages"
          note="Collapse a long run of messages from the same sender."
          extra={
            <PrefSwitch
              label="Collapse repeated messages from one sender"
              on={prefs.threadAutoDigest}
              onChange={(on) => patchAppPrefs({ threadAutoDigest: on })}
            />
          }
        />

        <GeneralSection
          kicker="Width"
          note="Max width of the thread and the composer."
          extra={
            <ChoiceSegment
              label="Thread width"
              value={prefs.threadWidth}
              options={THREAD_WIDTHS}
              onChange={(id) => patchAppPrefs({ threadWidth: id })}
            />
          }
        />

        <GeneralSection
          kicker="Quotes"
          note="How a quoted reply shows inside a bubble."
          extra={
            <ChoiceSegment
              label="Quotes"
              value={prefs.threadQuoteStyle}
              options={THREAD_QUOTE_STYLES}
              onChange={(id) => patchAppPrefs({ threadQuoteStyle: id })}
            />
          }
        />

        <GeneralSection
          kicker="Collapse long messages after"
          note="Long messages collapse. Click a collapsed message to open the full thing."
          extra={
            <ChoiceSegment
              label="Collapse long messages after"
              value={prefs.messagePreviewLength}
              options={PREVIEW_LENGTHS}
              onChange={(id) => patchAppPrefs({ messagePreviewLength: id as MessagePreviewLength })}
            />
          }
        />

        <SettingsTeamSection state={state} />
      </div>
    </div>
  );
}

function ChoiceSegment<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; title: string; detail?: string }[];
  onChange: (id: T) => void;
}) {
  return (
    <div className="pref-segment" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          className={value === option.id ? "is-active" : undefined}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          title={option.detail}
          onClick={() => onChange(option.id)}
        >
          {option.title}
        </button>
      ))}
    </div>
  );
}
