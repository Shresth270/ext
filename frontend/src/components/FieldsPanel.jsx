// "Fields requiring your attention" — every field the bot did not fill, with
// its status and reason, and a way to complete it here or in the live
// browser. Required fields are always listed; nothing incomplete is hidden.
import { useEffect, useState } from 'react';
import { api, errorText } from '../api/client';
import { Alert, Badge, Button } from './ui';
import { FIELD_STATUS_LABELS } from '../labels';

const tone = { FILLED: 'good', NEEDS_USER_CONFIRMATION: 'warn', NEEDS_USER_INPUT: 'bad', VALIDATION_ERROR: 'bad', AMBIGUOUS_MAPPING: 'warn', UNSUPPORTED_FIELD: 'warn', OPTIONAL_NOT_FILLED: 'neutral', WAITING_FOR_VERIFICATION: 'info' };

// The portal says "NA" / "Not applicable" / "if none" for this field.
const NA_TEXT = /\bN\.?\s?A\.?\b|not applicable|if none|\bnil\b/i;
const NA_OPTION = /^(n\.?\s?a\.?|not applicable|none|nil)$/i;
// The sentence of a section's instructions that says what to enter ("… enter NA …").
const naSentence = (note) => {
  const s = note.split(/(?<=[.!?])\s+/).find((x) => NA_TEXT.test(x)) || note;
  return s.length > 220 ? `${s.slice(0, 220)}…` : s;
};

// The same kind of control as on the portal, with its placeholder, hint and
// choices, so a field can be completed here instead of on the portal.
function FieldEditor({ appId, field, docs, onDone }) {
  const [value, setValue] = useState(field.value ?? '');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(null); // which button is working
  const [error, setError] = useState(null); // shown next to this field, not at the top of the page
  const run = async (fn, which = 'fill') => {
    setBusy(which);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const save = (v = value) => run(() => api(`/applications/${appId}/fields/${field._id}`, { method: 'PATCH', body: { value: v } }));
  const confirm = () => run(() => api(`/applications/${appId}/fields/${field._id}/confirm`, { method: 'POST', body: { acknowledged: true } }));
  const skip = () => run(() => api(`/applications/${appId}/fields/${field._id}/skip`, { method: 'POST', body: { acknowledged: true } }), 'skip');
  const focus = () => run(() => api(`/applications/${appId}/fields/${field._id}/focus`, { method: 'POST' }), 'focus');
  const loadChoices = () => run(() => api(`/applications/${appId}/fields/${field._id}/options`, { method: 'POST' }), 'options');

  if (field.controlType === 'password') return <span className="muted small">Set during registration review</span>;

  const ct = field.controlType;
  const options = field.options || [];
  const hasOptions = ['select', 'radio', 'combobox', 'multiselect'].includes(ct) && options.length > 0;
  const portalText = `${field.placeholder || ''} ${field.hint || ''} ${field.sectionNote || ''}`;
  const naOption = hasOptions ? options.find((o) => NA_OPTION.test(o.label)) : null;
  const naText = !hasOptions && !['checkbox', 'file'].includes(ct) && NA_TEXT.test(portalText);
  const pick = (v) => {
    setValue(v);
    if (v !== '' && v !== null) save(v); // a choice applies straight away
  };
  const placeholder = field.placeholder || (ct === 'date-text' ? 'dd/mm/yyyy' : '');
  const textInput = (type = 'text') => (
    <input
      type={type}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && value !== '' && save()}
      placeholder={placeholder}
      maxLength={field.maxLength || undefined}
      aria-label={field.label}
    />
  );

  let input;
  let applyOnChange = false;
  if (ct === 'radio' && hasOptions) {
    applyOnChange = true;
    input = (
      <div className="radio-row" role="radiogroup" aria-label={field.label}>
        {options.map((o) => (
          <label key={`${o.value}|${o.label}`} className="radio">
            <input type="radio" name={`r-${field._id}`} checked={value === o.label} onChange={() => pick(o.label)} disabled={Boolean(busy)} /> {o.label}
          </label>
        ))}
      </div>
    );
  } else if (ct === 'multiselect' && hasOptions) {
    const chosen = String(value || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    input = (
      <select multiple value={chosen} onChange={(e) => setValue(Array.from(e.target.selectedOptions).map((o) => o.value).join(', '))} aria-label={field.label} size={Math.min(6, options.length)}>
        {options.map((o) => (
          <option key={`${o.value}|${o.label}`} value={o.label}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else if (hasOptions) {
    applyOnChange = true;
    input = (
      <select value={value} onChange={(e) => pick(e.target.value)} aria-label={field.label} disabled={Boolean(busy)}>
        <option value="">{placeholder || 'Choose…'}</option>
        {options.map((o) => (
          <option key={`${o.value}|${o.label}`} value={o.label}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else if (ct === 'checkbox') {
    applyOnChange = true;
    input = (
      <label className="checkbox">
        <input type="checkbox" checked={value === true || value === 'true'} onChange={(e) => pick(e.target.checked)} disabled={Boolean(busy)} /> {field.label}
      </label>
    );
  } else if (ct === 'file') {
    input = (
      <select value={value} onChange={(e) => setValue(e.target.value)} aria-label={field.label}>
        <option value="">Choose a document…</option>
        {docs.map((d) => (
          <option key={d._id} value={d._id}>
            {d.label} ({d.originalName})
          </option>
        ))}
      </select>
    );
  } else if (ct === 'textarea') {
    input = <textarea rows="3" value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} maxLength={field.maxLength || undefined} aria-label={field.label} />;
  } else if (ct === 'email' || ct === 'tel' || ct === 'number' || ct === 'url' || ct === 'date') {
    input = textInput(ct);
  } else {
    input = textInput('text');
  }

  const confirmable = field.status === 'NEEDS_USER_CONFIRMATION' && field.group !== 'relatives' && (field.proposedValue || field.isDeclaration);
  return (
    <div className="editor">
      {confirmable ? (
        <div className="confirm-box">
          {field.isDeclaration ? (
            <>
              <pre className="declaration">{field.declarationText || field.label}</pre>
              <label className="checkbox">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have read this declaration and agree to it
              </label>
              <Button busy={busy === 'fill'} disabled={!ack} onClick={confirm}>
                Sign / accept
              </Button>
            </>
          ) : (
            <>
              <span>
                Proposed: <strong>{field.proposedValue}</strong>
              </span>
              <Button busy={busy === 'fill'} onClick={confirm}>
                Confirm
              </Button>
            </>
          )}
        </div>
      ) : null}
      {!field.isDeclaration ? (
        <div className="row field-controls">
          {input}
          {!applyOnChange ? (
            <Button variant="secondary" busy={busy === 'fill'} disabled={value === '' || value === null || Boolean(busy)} onClick={() => save()}>
              {field.status === 'FILLED' ? 'Change' : field.skippedByUser ? 'Fill instead' : 'Fill'}
            </Button>
          ) : busy === 'fill' ? (
            <span className="muted small">Filling…</span>
          ) : null}
          {naOption && value !== naOption.label ? (
            <button type="button" className="chip" onClick={() => pick(naOption.label)} disabled={Boolean(busy)} title="The portal offers this choice">
              {naOption.label}
            </button>
          ) : null}
          {naText && value !== 'NA' ? (
            <button type="button" className="chip" onClick={() => save('NA')} disabled={Boolean(busy)} title="The portal asks for NA when this does not apply">
              Fill “NA”
            </button>
          ) : null}
          {ct === 'combobox' && !hasOptions ? (
            <button type="button" className="link" onClick={loadChoices} disabled={Boolean(busy)} title="Open this dropdown on the portal and show its choices here">
              {busy === 'options' ? 'Loading choices…' : 'Load the choices'}
            </button>
          ) : null}
          {field.required !== true && field.status !== 'FILLED' && !field.skippedByUser ? (
            <button type="button" className="link" onClick={skip} disabled={Boolean(busy)}>
              {busy === 'skip' ? 'Leaving blank…' : 'Leave blank'}
            </button>
          ) : null}
          <button type="button" className="link" onClick={focus} disabled={Boolean(busy)} title="Scroll to and highlight this field in the live browser">
            Show in browser
          </button>
        </div>
      ) : null}
      {field.maxLength && ['text', 'textarea', 'date-text'].includes(ct) ? (
        <div className="muted small">
          {String(value || '').length} / {field.maxLength} characters
        </div>
      ) : null}
      {error ? <div className="field-error">{error}</div> : null}
    </div>
  );
}

function RelativesForm({ appId, onDone, onError }) {
  const [has, setHas] = useState(null);
  const [rel, setRel] = useState({ companyName: '', name: '', relationship: '', designation: '', otherRelationship: '' });
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      await api(`/applications/${appId}/relatives`, { method: 'POST', body: has ? { hasRelative: true, relatives: [rel] } : { hasRelative: false } });
      onDone();
    } catch (err) {
      onError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="relatives">
      <p>
        <strong>Do you have a relative working at this company or its group companies?</strong> If you answer No and the form asks for “NA”, NA is entered in that section.
      </p>
      <div className="row">
        <label className="checkbox">
          <input type="radio" name="hasRel" checked={has === false} onChange={() => setHas(false)} /> No
        </label>
        <label className="checkbox">
          <input type="radio" name="hasRel" checked={has === true} onChange={() => setHas(true)} /> Yes
        </label>
      </div>
      {has ? (
        <div className="form-grid">
          {[
            ['companyName', 'Company'],
            ['name', 'Relative’s name'],
            ['relationship', 'Relationship'],
            ['otherRelationship', 'Other relationship (if not listed)'],
            ['designation', 'Designation'],
          ].map(([k, l]) => (
            <input key={k} placeholder={l} aria-label={l} value={rel[k]} onChange={(e) => setRel({ ...rel, [k]: e.target.value })} />
          ))}
        </div>
      ) : null}
      <Button busy={busy} disabled={has === null} onClick={submit}>
        Save answer
      </Button>
    </div>
  );
}

export default function FieldsPanel({ appId, fields, phase, onChange, companyName }) {
  const [docs, setDocs] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api('/documents').then((r) => setDocs(r.documents)).catch(() => {});
  }, []);

  // Registration password / visibility / opt-ins / terms are decided in the
  // approval form above, not here.
  const DECISION_KEYS = ['password', 'passwordConfirm', 'profileVisibility', 'jobAlertsOptIn', 'careerUpdatesOptIn', 'termsAcceptance'];
  const list = fields.filter((f) => f.phase === phase && !(phase === 'REGISTRATION' && DECISION_KEYS.includes(f.profileKey)));
  const relatives = list.filter((f) => f.group === 'relatives');
  const relativesPending = relatives.some((f) => f.status === 'NEEDS_USER_CONFIRMATION');
  const notRel = list.filter((f) => f.group !== 'relatives' || !relativesPending);
  // Questions the bot has never seen: answered once, then remembered.
  const learn = notRel.filter((f) => f.learnable && f.status !== 'FILLED' && f.status !== 'NEEDS_USER_CONFIRMATION' && !f.skippedByUser);
  // Left blank by you (now, or remembered from an earlier application).
  const skipped = notRel.filter((f) => f.skippedByUser && f.status !== 'FILLED');
  const rest = notRel.filter((f) => !learn.includes(f) && !skipped.includes(f));
  const confirm = rest.filter((f) => f.status === 'NEEDS_USER_CONFIRMATION');
  const required = rest.filter((f) => f.status !== 'FILLED' && f.status !== 'NEEDS_USER_CONFIRMATION' && f.required === true);
  const optional = rest.filter((f) => f.status !== 'FILLED' && f.status !== 'NEEDS_USER_CONFIRMATION' && f.required !== true);
  const filled = list.filter((f) => f.status === 'FILLED');
  const sensitiveCount = confirm.filter((f) => !f.isDeclaration && f.proposedValue).length;

  const done = () => {
    setError(null);
    onChange();
  };

  const row = (f) => (
    <div key={f._id} className={`field-row status-${f.status}`}>
      <div className="field-row-head">
        <div>
          <div className="small muted">
            {companyName} › {f.section}
          </div>
          <strong>{f.label}</strong> {f.required === true ? <Badge tone="bad">required</Badge> : f.required === null ? <Badge>may be required</Badge> : <Badge>optional</Badge>} {f.sensitive ? <Badge tone="warn">sensitive</Badge> : null}{' '}
          {f.filledFromMemory ? <Badge tone="info">from memory</Badge> : null}
          {f.learnable && f.status !== 'FILLED' && !f.skippedByUser ? <Badge tone="info">new — remembered after you answer</Badge> : null}
          {f.remembered ? <Badge tone="good">remembered</Badge> : null}
        </div>
        <Badge tone={f.skippedByUser && f.status !== 'FILLED' ? 'info' : tone[f.status]}>{f.skippedByUser && f.status !== 'FILLED' ? 'Left blank by you' : FIELD_STATUS_LABELS[f.status]}</Badge>
      </div>
      {f.hint ? <div className="small portal-hint">{f.hint}</div> : null}
      {f.sectionNote && NA_TEXT.test(f.sectionNote) ? (
        <div className="small portal-note" title={f.sectionNote}>
          Portal says: {naSentence(f.sectionNote)}
        </div>
      ) : null}
      {f.reason ? <div className="small reason">{f.reason}</div> : null}
      {f.status === 'FILLED' && f.value ? <div className="small">Current value: {f.value}</div> : null}
      <FieldEditor key={`${f._id}-${f.skippedByUser}-${f.status}`} appId={appId} field={f} docs={docs} onDone={done} />
    </div>
  );

  return (
    <div className="stack">
      <Alert tone="bad">{error}</Alert>
      <div className="row">
        <Button
          variant="secondary"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api(`/applications/${appId}/recheck`, { method: 'POST' });
              done();
            } catch (err) {
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          I filled fields in the live browser — re-check
        </Button>
      </div>

      {learn.length ? (
        <section className="group group-learn">
          <h3>
            New questions <Badge tone="info">{learn.length}</Badge>
          </h3>
          <p className="muted small">The bot has not seen these before. Answer each one once{learn.some((f) => f.required !== true) ? ' (or choose “Leave blank” for optional ones)' : ''} — it remembers your answer and fills similar questions on its own next time.</p>
          {learn.map(row)}
        </section>
      ) : null}

      {relativesPending ? (
        <section className="group">
          <h3>Relatives working at {companyName}</h3>
          <RelativesForm appId={appId} onDone={done} onError={setError} />
        </section>
      ) : null}

      <section className="group">
        <h3>
          Required fields needing attention <Badge tone={required.length ? 'bad' : 'good'}>{required.length}</Badge>
        </h3>
        {required.length === 0 ? <p className="muted small">None.</p> : required.map(row)}
      </section>

      <section className="group">
        <h3>
          Needs your confirmation <Badge tone={confirm.length ? 'warn' : 'good'}>{confirm.length}</Badge>
          {sensitiveCount > 1 ? (
            <Button
              variant="secondary"
              onClick={() =>
                api(`/applications/${appId}/confirm-sensitive`, { method: 'POST' })
                  .then(done)
                  .catch((e) => setError(errorText(e)))
              }
            >
              Confirm all {sensitiveCount} proposed values
            </Button>
          ) : null}
        </h3>
        {confirm.length === 0 ? <p className="muted small">None.</p> : confirm.map(row)}
      </section>

      <section className="group">
        <h3>
          Optional, unrecognised or unknown fields <Badge>{optional.length}</Badge>
        </h3>
        {optional.length === 0 ? <p className="muted small">None.</p> : optional.map(row)}
      </section>

      {skipped.length ? (
        <details className="group" open>
          <summary>
            Left blank by you <Badge tone="info">{skipped.length}</Badge> <span className="muted small">— remembered: similar fields are left blank on your next applications. Use “Fill instead” to change your mind.</span>
          </summary>
          {skipped.map(row)}
        </details>
      ) : null}

      <details className="group">
        <summary>
          Filled fields ({filled.length}) — review or correct any value
        </summary>
        {filled.map(row)}
      </details>
    </div>
  );
}
