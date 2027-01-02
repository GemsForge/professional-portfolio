"use client";

import { EditableText, EditSurface } from "@gemsforge/ui";
import { BOOKING_LABEL_MAX } from "@/lib/booking-content";

/**
 * The Contact page's Book a call button with its words changed in place, shared
 * by the Booking link tool and Settings. It draws the button's look only: the
 * text inside is a text box, so it never opens the booking page.
 *
 * @param id Starts the error's id, so two editors never share one.
 * @param value The button text being edited.
 * @param error Why the text can't be saved, shown under the button.
 * @param onChange Called with the new text, cut to the saved limit.
 */
export function BookingButtonText({ id, value, error, onChange }: { id: string; value: string; error?: string; onChange: (label: string) => void }) {
  const errorId = `${id}-error`;
  return (
    <EditSurface title="Button on the Contact page" hint="Click its words to change them" headingLevel={3}>
      <EditableText className="gf-btn" label="Button text" value={value} invalid={!!error} aria-describedby={error ? errorId : undefined}
        onChange={(text) => onChange(text.slice(0, BOOKING_LABEL_MAX))} />
      {error ? <p className="gf-error" id={errorId}>{error}</p> : null}
    </EditSurface>
  );
}
