import { useId, useState } from 'react';
import type { Bill, Section } from '../../api/types';
import { SECTIONS } from '../../api/types';
import { formatDate, formatRupees, SECTION_LABEL } from '../../lib/format';

interface BillPanelProps {
  bill: Bill;
  onBillOpened: () => void;
  onSectionOpened: (section: Section) => void;
}

function SectionBody({ bill, section }: { bill: Bill; section: Section }) {
  switch (section) {
    case 'patient':
      return (
        <dl className="kv">
          <dt>Name</dt>
          <dd>{bill.patient.name}</dd>
          <dt>Age</dt>
          <dd>{bill.patient.age}</dd>
          <dt>Gender</dt>
          <dd>{bill.patient.gender}</dd>
        </dl>
      );
    case 'dates':
      return (
        <dl className="kv">
          <dt>Admitted</dt>
          <dd>{formatDate(bill.admission_date)}</dd>
          <dt>Discharged</dt>
          <dd>{formatDate(bill.discharge_date)}</dd>
        </dl>
      );
    case 'amounts':
      return (
        <div>
          <ul className="lines">
            {bill.line_items.map((item) => (
              <li key={item.label}>
                <span>{item.label}</span>
                <span>{formatRupees(item.amount)}</span>
              </li>
            ))}
          </ul>
          <p className="lines__total">
            <span>Total</span>
            <strong>{formatRupees(bill.total_amount)}</strong>
          </p>
        </div>
      );
    case 'exclusions':
      return bill.exclusions.length ? (
        <ul className="plain">
          {bill.exclusions.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">No exclusions are listed on the bill.</p>
      );
  }
}

/** The original bill. Closed until opened; then each of the four sections opens on its own. */
export function BillPanel({ bill, onBillOpened, onSectionOpened }: BillPanelProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [openSections, setOpenSections] = useState<Set<Section>>(new Set());

  function openBill() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    onBillOpened();
  }

  function toggle(section: Section) {
    // The event is recorded here, not inside the state updater: React may run updaters twice.
    const opening = !openSections.has(section);
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (opening) next.add(section);
      else next.delete(section);
      return next;
    });
    if (opening) onSectionOpened(section);
  }

  return (
    <section className="card bill" aria-labelledby={`${id}-title`}>
      <h2 className="h2" id={`${id}-title`}>
        Original bill
      </h2>
      <button
        type="button"
        className="btn bill__toggle"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={openBill}
      >
        {open ? 'Close original bill' : 'Open original bill'}
      </button>

      <div id={`${id}-body`} hidden={!open} className="bill__body">
        <p className="muted bill__meta">
          {bill.hospital}. Claim {bill.claim_ref}. {bill.diagnosis}.
        </p>
        <div className="sections">
          {SECTIONS.map((section) => {
            const isOpen = openSections.has(section);
            return (
              <div className="section" key={section}>
                <h3 className="section__head">
                  <button
                    type="button"
                    className="section__btn"
                    aria-expanded={isOpen}
                    aria-controls={`${id}-${section}`}
                    onClick={() => toggle(section)}
                  >
                    <span>{SECTION_LABEL[section]}</span>
                    <span aria-hidden="true" className="section__chev">
                      {isOpen ? '−' : '+'}
                    </span>
                  </button>
                </h3>
                <div id={`${id}-${section}`} hidden={!isOpen} className="section__body">
                  <SectionBody bill={bill} section={section} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
