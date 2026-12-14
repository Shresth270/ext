// The central professional profile: the single source of truth for every
// registration and application. Organised in tabs; lists (employment,
// languages, aircraft...) are edited as rows.
import { useEffect, useRef, useState } from 'react';
import { api, errorText } from '../api/client';
import { Alert, Badge, Button, Card, Empty, Field } from '../components/ui';
import { when } from '../labels';

const TABS = ['Personal', 'Contact & address', 'Professional', 'Employment history', 'Compensation & notice', 'Preferences', 'Languages', 'Achievements & skills', 'Disability', 'Aviation', 'Documents'];
const SECTIONS = ['personal', 'contact', 'address', 'disability', 'professional', 'employmentHistory', 'projects', 'compensation', 'notice', 'preferences', 'languages', 'additional', 'certifications', 'skills', 'aviation'];

const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setIn(obj, path, value) {
  const keys = path.split('.');
  const copy = Array.isArray(obj) ? [...obj] : { ...obj };
  let cur = copy;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const k = keys[i];
    cur[k] = Array.isArray(cur[k]) ? [...cur[k]] : { ...(cur[k] || {}) };
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
  return copy;
}

function cleanForSave(p) {
  const strip = (v) => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, val] of Object.entries(v)) if (!['createdAt', 'updatedAt', '__v'].includes(k)) o[k] = strip(val);
      return o;
    }
    return v;
  };
  const out = {};
  for (const s of SECTIONS) if (p[s] !== undefined) out[s] = strip(p[s]);
  return out;
}

export default function Profile() {
  const [profile, setProfile] = useState(null);
  const [completeness, setCompleteness] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/profile').then((r) => {
      setProfile(r.profile);
      setCompleteness(r.completeness);
    });
  }, []);

  if (!profile) return <p className="muted">Loading…</p>;

  const bind = (path, kind = 'text') => ({
    value: get(profile, path) ?? '',
    onChange: (e) => {
      let v = e.target.value;
      if (kind === 'number') v = v === '' ? null : Number(v);
      if (kind === 'text' || kind === 'date') v = v === '' ? null : v;
      setProfile(setIn(profile, path, v));
    },
  });
  const yesNo = (path) => ({
    value: get(profile, path) === true ? 'yes' : get(profile, path) === false ? 'no' : '',
    onChange: (e) => setProfile(setIn(profile, path, e.target.value === '' ? null : e.target.value === 'yes')),
  });
  const check = (path) => ({ checked: Boolean(get(profile, path)), onChange: (e) => setProfile(setIn(profile, path, e.target.checked)) });
  const list = (path) => get(profile, path) || [];
  const addRow = (path, row) => setProfile(setIn(profile, path, [...list(path), row]));
  const removeRow = (path, i) => setProfile(setIn(profile, path, list(path).filter((_, j) => j !== i)));
  const row = (path, i, key, kind = 'text') => bind(`${path}.${i}.${key}`, kind);

  async function save() {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const r = await api('/profile', { method: 'PUT', body: cleanForSave(profile) });
      setProfile(r.profile);
      setCompleteness(r.completeness);
      setMsg('Profile saved.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const YesNo = ({ path }) => (
    <select {...yesNo(path)}>
      <option value="">Not answered</option>
      <option value="yes">Yes</option>
      <option value="no">No</option>
    </select>
  );

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Professional profile</h1>
          <p className="muted">Used for every registration and application. Anything missing here is left blank on forms and shown to you to fill.</p>
        </div>
        <div className="row">
          {completeness ? <Badge tone={completeness.percent === 100 ? 'good' : 'warn'}>{completeness.percent}% complete</Badge> : null}
          {tab !== 'Documents' ? (
            <Button onClick={save} busy={busy}>
              Save profile
            </Button>
          ) : null}
        </div>
      </div>
      <Alert tone="good">{msg}</Alert>
      <Alert tone="bad">{error}</Alert>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'tab active' : 'tab'} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'Personal' && (
        <Card>
          <div className="form-grid">
            <Field label="Salutation">
              <select {...bind('personal.salutation')}>
                <option value="">—</option>
                {['Mr.', 'Ms.', 'Mrs.', 'Dr.', 'Mx.'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="First name">
              <input {...bind('personal.firstName')} />
            </Field>
            <Field label="Middle name">
              <input {...bind('personal.middleName')} />
            </Field>
            <Field label="Last name">
              <input {...bind('personal.lastName')} />
            </Field>
            <Field label="Full legal name" hint="Exactly as on official documents. Never derived from first + last name.">
              <input {...bind('personal.fullLegalName')} />
            </Field>
            <Field label="Date of birth">
              <input type="date" {...bind('personal.dateOfBirth', 'date')} />
            </Field>
            <Field label="Gender">
              <select {...bind('personal.gender')}>
                <option value="">Not provided</option>
                {['Female', 'Male', 'Non-binary', 'Prefer not to say'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Nationality">
              <input {...bind('personal.nationality')} placeholder="e.g. Indian" />
            </Field>
            <Field label="Marital status">
              <select {...bind('personal.maritalStatus')}>
                <option value="">Not provided</option>
                {['Single', 'Married', 'Divorced', 'Widowed', 'Separated'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Restarting after a career break?">
              <YesNo path="personal.restartingAfterCareerBreak" />
            </Field>
          </div>
          <div className="sensitive">
            <h3>Name as per Aadhaar (optional)</h3>
            <p className="muted small">Only provide this if you want it used for legal declarations that ask for it. It is used only after you confirm it here, and you confirm it again on each application.</p>
            <div className="form-grid">
              <Field label="Full name as per Aadhaar">
                <input {...bind('personal.aadhaarName')} />
              </Field>
              <label className="checkbox">
                <input type="checkbox" {...check('personal.aadhaarNameConfirmed')} /> This exactly matches my Aadhaar card; use it for declarations
              </label>
            </div>
          </div>
          <p className="muted small">Date of birth, gender, marital status and disability details are always shown to you for confirmation before they are entered on a portal.</p>
        </Card>
      )}

      {tab === 'Contact & address' && (
        <Card>
          <div className="form-grid">
            <Field label="Email" hint={profile.contact?.emailVerified ? 'Verified' : 'Used for registrations and applications'}>
              <input type="email" {...bind('contact.email')} />
            </Field>
            <Field label="Country calling code" hint="e.g. +91">
              <input {...bind('contact.phoneCountryCode')} />
            </Field>
            <Field label="Primary phone (national number)">
              <input {...bind('contact.phone')} inputMode="tel" />
            </Field>
            <Field label="Alternate phone">
              <input {...bind('contact.alternatePhone')} inputMode="tel" />
            </Field>
            <Field label="LinkedIn URL">
              <input {...bind('contact.linkedinUrl')} />
            </Field>
            <Field label="Portfolio URL">
              <input {...bind('contact.portfolioUrl')} />
            </Field>
            <Field label="Country of residence">
              <input {...bind('address.country')} placeholder="e.g. India" />
            </Field>
            <Field label="State / province">
              <input {...bind('address.state')} />
            </Field>
            <Field label="City">
              <input {...bind('address.city')} />
            </Field>
            <Field label="Postal code">
              <input {...bind('address.postalCode')} />
            </Field>
          </div>
        </Card>
      )}

      {tab === 'Professional' && (
        <Card>
          <div className="form-grid">
            <Field label="Current company">
              <input {...bind('professional.currentCompany')} />
            </Field>
            <Field label="Current designation">
              <input {...bind('professional.currentDesignation')} />
            </Field>
            <Field label="Department / function">
              <input {...bind('professional.currentDepartment')} />
            </Field>
            <Field label="Industry">
              <input {...bind('professional.currentIndustry')} />
            </Field>
            <Field label="Employment status">
              <select {...bind('professional.employmentStatus')}>
                <option value="">—</option>
                <option value="EMPLOYED">Employed</option>
                <option value="SERVING_NOTICE">Serving notice</option>
                <option value="BETWEEN_JOBS">Between jobs</option>
                <option value="FREELANCE">Freelance</option>
              </select>
            </Field>
            <Field label="Start date at current employer">
              <input type="date" {...bind('professional.employmentStartDate', 'date')} />
            </Field>
            <Field label="Total experience (months)" hint="Used for “Experience (in months)” fields">
              <input type="number" min="0" {...bind('professional.totalExperienceMonths', 'number')} />
            </Field>
            <Field label="Relevant experience (months)" hint="Kept separate from total experience">
              <input type="number" min="0" {...bind('professional.relevantExperienceMonths', 'number')} />
            </Field>
          </div>
        </Card>
      )}

      {tab === 'Employment history' && (
        <Card title="Employment history" actions={<Button variant="secondary" onClick={() => addRow('employmentHistory', { company: '', currentlyWorking: false, skills: [] })}>Add employer</Button>}>
          {list('employmentHistory').length === 0 ? <Empty>No employment records. Work-experience sections on forms will be left empty (or removed when the form says so).</Empty> : null}
          {list('employmentHistory').map((e, i) => (
            <div className="row-card" key={e._id || i}>
              <div className="form-grid">
                <Field label="Company" required>
                  <input {...row('employmentHistory', i, 'company')} />
                </Field>
                <Field label="Designation">
                  <input {...row('employmentHistory', i, 'designation')} />
                </Field>
                <Field label="Function / department">
                  <input {...row('employmentHistory', i, 'department')} />
                </Field>
                <Field label="Industry">
                  <input {...row('employmentHistory', i, 'industry')} />
                </Field>
                <Field label="Country">
                  <input {...row('employmentHistory', i, 'country')} />
                </Field>
                <Field label="State">
                  <input {...row('employmentHistory', i, 'state')} />
                </Field>
                <Field label="City">
                  <input {...row('employmentHistory', i, 'city')} />
                </Field>
                <Field label="From">
                  <input type="date" {...row('employmentHistory', i, 'startDate', 'date')} />
                </Field>
                <Field label="To">
                  <input type="date" {...row('employmentHistory', i, 'endDate', 'date')} disabled={e.currentlyWorking} />
                </Field>
                <label className="checkbox">
                  <input type="checkbox" {...check(`employmentHistory.${i}.currentlyWorking`)} /> I currently work here
                </label>
                <Field label="Skills (comma separated)">
                  <input value={(e.skills || []).join(', ')} onChange={(ev) => setProfile(setIn(profile, `employmentHistory.${i}.skills`, ev.target.value.split(',').map((s) => s.trim()).filter(Boolean)))} />
                </Field>
              </div>
              <Field label="Responsibilities">
                <textarea rows="2" {...row('employmentHistory', i, 'responsibilities')} />
              </Field>
              <Field label="Achievements">
                <textarea rows="2" {...row('employmentHistory', i, 'achievements')} />
              </Field>
              <button type="button" className="link danger" onClick={() => removeRow('employmentHistory', i)}>
                Remove this employer
              </button>
            </div>
          ))}
        </Card>
      )}

      {tab === 'Compensation & notice' && (
        <Card>
          <p className="muted small">Each value is kept separate and only ever used for the matching field: fixed pay is never sent as CTC, and expected CTC is never sent as current CTC.</p>
          <div className="form-grid">
            <Field label="Current fixed annual pay (₹)">
              <input type="number" min="0" {...bind('compensation.currentFixedAnnual', 'number')} />
            </Field>
            <Field label="Current variable pay (₹ / year)">
              <input type="number" min="0" {...bind('compensation.currentVariableAnnual', 'number')} />
            </Field>
            <Field label="Current CTC (₹)">
              <input type="number" min="0" {...bind('compensation.currentCtc', 'number')} />
            </Field>
            <Field label="Expected CTC (₹)">
              <input type="number" min="0" {...bind('compensation.expectedCtc', 'number')} />
            </Field>
            <Field label="Other benefits">
              <input {...bind('compensation.otherBenefits')} />
            </Field>
          </div>
          <h3>Notice period</h3>
          <div className="form-grid">
            <Field label="Serving notice period?">
              <YesNo path="notice.servingNotice" />
            </Field>
            <Field label="Notice period (days)">
              <input type="number" min="0" {...bind('notice.noticePeriodDays', 'number')} />
            </Field>
            <Field label="Notice started on">
              <input type="date" {...bind('notice.noticeStartDate', 'date')} />
            </Field>
            <Field label="Last working day" hint="Only used once confirmed here">
              <input type="date" {...bind('notice.lastWorkingDay', 'date')} />
            </Field>
            <Field label="Earliest joining date">
              <input type="date" {...bind('notice.earliestJoiningDate', 'date')} />
            </Field>
          </div>
        </Card>
      )}

      {tab === 'Preferences' && (
        <Card>
          <div className="form-grid">
            {[
              ['preferences.targetTitles', 'Target job titles'],
              ['preferences.targetIndustries', 'Target industries'],
              ['preferences.preferredCompanies', 'Preferred companies'],
              ['preferences.preferredLocations', 'Preferred locations'],
            ].map(([p, label]) => (
              <Field key={p} label={label} hint="Comma separated">
                <input value={(get(profile, p) || []).join(', ')} onChange={(e) => setProfile(setIn(profile, p, e.target.value.split(',').map((s) => s.trim()).filter(Boolean)))} />
              </Field>
            ))}
            <Field label="Willing to relocate?" hint="Left for you to answer on forms until set">
              <YesNo path="preferences.willingToRelocate" />
            </Field>
            <Field label="Work mode">
              <select {...bind('preferences.workMode')}>
                <option value="">—</option>
                <option value="REMOTE">Remote</option>
                <option value="HYBRID">Hybrid</option>
                <option value="ONSITE">On-site</option>
                <option value="ANY">Any</option>
              </select>
            </Field>
            <Field label="Compensation expectations (note)">
              <input {...bind('preferences.expectedCompensationNote')} />
            </Field>
            <Field label="Notice period preferences">
              <input {...bind('preferences.noticePreference')} />
            </Field>
          </div>
        </Card>
      )}

      {tab === 'Languages' && (
        <Card title="Languages" actions={<Button variant="secondary" onClick={() => addRow('languages', { language: '' })}>Add language</Button>}>
          {list('languages').length === 0 ? <Empty>No languages added.</Empty> : null}
          {list('languages').map((l, i) => (
            <div className="row-card form-grid" key={l._id || i}>
              <Field label="Language" required>
                <input {...row('languages', i, 'language')} />
              </Field>
              <Field label="Variant">
                <input {...row('languages', i, 'variant')} />
              </Field>
              {['speaking', 'reading', 'writing'].map((k) => (
                <Field key={k} label={`${k[0].toUpperCase()}${k.slice(1)}`}>
                  <select {...row('languages', i, k)}>
                    <option value="">—</option>
                    {['Basic', 'Intermediate', 'Advanced', 'Native'].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </Field>
              ))}
              <button type="button" className="link danger" onClick={() => removeRow('languages', i)}>
                Remove
              </button>
            </div>
          ))}
        </Card>
      )}

      {tab === 'Achievements & skills' && (
        <Card>
          <Field label="Professional achievements">
            <textarea rows="3" {...bind('additional.professionalAchievements')} />
          </Field>
          <Field label="Academic & professional extracurricular activities">
            <textarea rows="3" {...bind('additional.extracurricularAcademicProfessional')} />
          </Field>
          <Field label="Hobbies & interests">
            <textarea rows="2" {...bind('additional.hobbiesInterests')} />
          </Field>
          <h3>Skills</h3>
          {list('skills').map((s, i) => (
            <div className="row form-grid" key={s._id || i}>
              <input aria-label="Skill" {...row('skills', i, 'name')} />
              <select aria-label="Proficiency" {...row('skills', i, 'proficiency')}>
                <option value="">—</option>
                {['Beginner', 'Intermediate', 'Advanced', 'Expert'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <button type="button" className="link danger" onClick={() => removeRow('skills', i)}>
                Remove
              </button>
            </div>
          ))}
          <Button variant="secondary" onClick={() => addRow('skills', { name: '' })}>
            Add skill
          </Button>
          <h3>Certifications</h3>
          {list('certifications').map((c, i) => (
            <div className="row form-grid" key={c._id || i}>
              <input aria-label="Certification" placeholder="Name" {...row('certifications', i, 'name')} />
              <input aria-label="Issuer" placeholder="Issuer" {...row('certifications', i, 'issuer')} />
              <input aria-label="Date" type="date" {...row('certifications', i, 'date', 'date')} />
              <button type="button" className="link danger" onClick={() => removeRow('certifications', i)}>
                Remove
              </button>
            </div>
          ))}
          <Button variant="secondary" onClick={() => addRow('certifications', { name: '' })}>
            Add certification
          </Button>
          <h3>Professional projects</h3>
          {list('projects').map((p, i) => (
            <div className="row-card" key={p._id || i}>
              <div className="form-grid">
                <Field label="Project">
                  <input {...row('projects', i, 'name')} />
                </Field>
                <Field label="Link">
                  <input {...row('projects', i, 'url')} />
                </Field>
              </div>
              <Field label="Description">
                <textarea rows="2" {...row('projects', i, 'description')} />
              </Field>
              <button type="button" className="link danger" onClick={() => removeRow('projects', i)}>
                Remove
              </button>
            </div>
          ))}
          <Button variant="secondary" onClick={() => addRow('projects', { name: '' })}>
            Add project
          </Button>
        </Card>
      )}

      {tab === 'Disability' && (
        <Card className="sensitive">
          <p className="muted">Sensitive information. Only used when an application asks for it, and only after you confirm it on that application.</p>
          <div className="form-grid">
            <Field label="Do you have a disability?">
              <YesNo path="disability.hasDisability" />
            </Field>
            {profile.disability?.hasDisability ? (
              <>
                <Field label="Type of disability">
                  <input {...bind('disability.type')} />
                </Field>
                <Field label="Percentage">
                  <input type="number" min="0" max="100" {...bind('disability.percentage', 'number')} />
                </Field>
                <Field label="Certificate issuing authority">
                  <input {...bind('disability.issuingAuthority')} />
                </Field>
                <Field label="Certificate date">
                  <input type="date" {...bind('disability.certificateDate', 'date')} />
                </Field>
                <Field label="Certificate or UDID number">
                  <input {...bind('disability.certificateNumber')} />
                </Field>
              </>
            ) : null}
          </div>
        </Card>
      )}

      {tab === 'Aviation' && (
        <Card>
          <p className="muted">Only needed for pilot roles. Leave unticked otherwise; these sections are then left empty (or removed where the form says they are not applicable).</p>
          <label className="checkbox">
            <input type="checkbox" {...check('aviation.isCadetApplicant')} /> I am a cadet pilot applicant
          </label>
          <label className="checkbox">
            <input type="checkbox" {...check('aviation.isExperiencedPilot')} /> I am an experienced pilot
          </label>
          {profile.aviation?.isCadetApplicant ? (
            <>
              <h3>Cadet evaluation history</h3>
              {list('aviation.cadetEvaluations').map((c, i) => (
                <div className="row-card form-grid" key={c._id || i}>
                  <Field label="Assessment stage">
                    <input {...row('aviation.cadetEvaluations', i, 'assessmentStage')} />
                  </Field>
                  <Field label="FTO name">
                    <input {...row('aviation.cadetEvaluations', i, 'ftoName')} />
                  </Field>
                  <Field label="Last attempt date">
                    <input type="date" {...row('aviation.cadetEvaluations', i, 'lastAttemptDate', 'date')} />
                  </Field>
                  <Field label="Attempts">
                    <input type="number" min="0" {...row('aviation.cadetEvaluations', i, 'attempts', 'number')} />
                  </Field>
                  <Field label="Result">
                    <input {...row('aviation.cadetEvaluations', i, 'result')} />
                  </Field>
                  <button type="button" className="link danger" onClick={() => removeRow('aviation.cadetEvaluations', i)}>
                    Remove
                  </button>
                </div>
              ))}
              <Button variant="secondary" onClick={() => addRow('aviation.cadetEvaluations', {})}>
                Add evaluation
              </Button>
            </>
          ) : null}
          {profile.aviation?.isExperiencedPilot ? (
            <>
              <h3>Aircraft experience</h3>
              {list('aviation.aircraft').map((c, i) => (
                <div className="row-card form-grid" key={c._id || i}>
                  <Field label="Aircraft type">
                    <input {...row('aviation.aircraft', i, 'aircraftType')} />
                  </Field>
                  <Field label="Aircraft name">
                    <input {...row('aviation.aircraft', i, 'aircraftName')} />
                  </Field>
                  <Field label="MTOW (kg)">
                    <input type="number" min="0" {...row('aviation.aircraft', i, 'mtowKg', 'number')} />
                  </Field>
                  <Field label="Captain hours">
                    <input type="number" min="0" {...row('aviation.aircraft', i, 'captainHours', 'number')} />
                  </Field>
                  <Field label="Co-pilot hours">
                    <input type="number" min="0" {...row('aviation.aircraft', i, 'copilotHours', 'number')} />
                  </Field>
                  <Field label="Total hours">
                    <input type="number" min="0" {...row('aviation.aircraft', i, 'totalHours', 'number')} />
                  </Field>
                  <button type="button" className="link danger" onClick={() => removeRow('aviation.aircraft', i)}>
                    Remove
                  </button>
                </div>
              ))}
              <Button variant="secondary" onClick={() => addRow('aviation.aircraft', {})}>
                Add aircraft
              </Button>
            </>
          ) : null}
        </Card>
      )}

      {tab === 'Documents' && <Documents />}
    </div>
  );
}

export function Documents() {
  const [docs, setDocs] = useState([]);
  const [category, setCategory] = useState('RESUME');
  const [label, setLabel] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const load = () => api('/documents').then((r) => setDocs(r.documents));
  useEffect(() => {
    load();
  }, []);

  async function upload(e) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append('file', file);
    form.append('category', category);
    if (label) form.append('label', label);
    try {
      await api('/documents', { method: 'POST', form });
      setLabel('');
      fileRef.current.value = '';
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Documents">
      <form className="row upload" onSubmit={upload}>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="RESUME">Resume</option>
          <option value="COVER_LETTER">Cover letter</option>
          <option value="ADDITIONAL">Additional document</option>
        </select>
        <input placeholder="Label, e.g. Backend resume v3" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input type="file" ref={fileRef} accept=".pdf,.docx,.doc,.rtf,.txt,.png,.jpg,.jpeg" aria-label="File" />
        <Button type="submit" busy={busy}>
          Upload
        </Button>
      </form>
      <Alert tone="bad">{error}</Alert>
      <p className="muted small">PDF and DOCX resumes are analysed; the file type is checked from the file's contents, not just its name. Only the document you choose for an application (or your default resume) is ever uploaded to a portal.</p>
      {docs.length === 0 ? <Empty>No documents yet.</Empty> : null}
      <table className="table">
        <tbody>
          {docs.map((d) => (
            <tr key={d._id}>
              <td>
                <strong>{d.label}</strong>
                <div className="muted small">
                  {d.originalName} · {d.extension.toUpperCase().slice(1)} · {Math.round(d.sizeBytes / 1024)} KB · {when(d.createdAt)}
                </div>
              </td>
              <td>
                <Badge>{d.category.replace('_', ' ').toLowerCase()}</Badge> {d.isDefault ? <Badge tone="good">default</Badge> : null}
              </td>
              <td className="row">
                {!d.isDefault ? (
                  <button type="button" className="link" onClick={() => api(`/documents/${d._id}`, { method: 'PATCH', body: { makeDefault: true } }).then(load)}>
                    Make default
                  </button>
                ) : null}
                <button type="button" className="link danger" onClick={() => api(`/documents/${d._id}`, { method: 'DELETE' }).then(load)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
