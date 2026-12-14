// Test fixture: a Greenhouse-style application form written in React, with
// controlled inputs, a typed-search location picker and an EEO section.
// Fictional company. Used only by the extension's automated tests.
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';

const CITIES = ['Vellore, Tamil Nadu, India', 'Chennai, Tamil Nadu, India', 'Bengaluru, Karnataka, India', 'Pune, Maharashtra, India'];

function LocationPicker({ value, onChange }) {
  const [text, setText] = useState(value || '');
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => CITIES.filter((c) => c.toLowerCase().includes(text.toLowerCase())), [text]);
  return (
    <div className="field" style={{ position: 'relative' }}>
      <label htmlFor="location">Location (City)*</label>
      <input
        id="location"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="location-list"
        autoComplete="off"
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          onChange('');
        }}
      />
      {open && matches.length > 0 && (
        <ul id="location-list" role="listbox" style={{ position: 'absolute', background: '#fff', border: '1px solid #999', listStyle: 'none', margin: 0, padding: 0, width: 300, zIndex: 3 }}>
          {matches.map((c) => (
            <li
              key={c}
              role="option"
              aria-selected={c === value}
              style={{ padding: 6, cursor: 'pointer' }}
              onMouseDown={(e) => {
                e.preventDefault();
                setText(c);
                onChange(c);
                setOpen(false);
              }}
            >
              {c}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function App() {
  const [s, setS] = useState({ firstName: '', lastName: '', email: '', phone: '', linkedin: '', github: '', website: '', school: '', degree: '', discipline: '', gpa: '', gradYear: '', heard: '', authorized: '', gender: '', why: '', location: '', resumeName: '' });
  const [submitted, setSubmitted] = useState(false);
  const set = (k) => (e) => setS((p) => ({ ...p, [k]: e.target.value }));
  const text = (k, label, required, type = 'text') => (
    <div className="field">
      <label htmlFor={k}>
        {label}
        {required ? '*' : ''}
      </label>
      <input id={k} name={k} type={type} value={s[k]} onChange={set(k)} required={required} />
    </div>
  );
  const select = (k, label, options, required) => (
    <div className="field">
      <label htmlFor={k}>
        {label}
        {required ? '*' : ''}
      </label>
      <select id={k} name={k} value={s[k]} onChange={set(k)} required={required}>
        <option value="">Select...</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
      }}
    >
      <h1>Software Engineering Intern — Acme Robotics</h1>
      <h2>Personal information</h2>
      {text('firstName', 'First Name', true)}
      {text('lastName', 'Last Name', true)}
      {text('email', 'Email', true, 'email')}
      {text('phone', 'Phone', true, 'tel')}
      <LocationPicker value={s.location} onChange={(v) => setS((p) => ({ ...p, location: v }))} />
      <div className="field">
        <label htmlFor="resume">Resume/CV*</label>
        <input id="resume" name="resume" type="file" accept=".pdf,.doc,.docx" required onChange={(e) => setS((p) => ({ ...p, resumeName: e.target.files[0] ? e.target.files[0].name : '' }))} />
      </div>
      <h2>Links</h2>
      {text('linkedin', 'LinkedIn Profile', false, 'url')}
      {text('github', 'GitHub', false, 'url')}
      {text('website', 'Website', false, 'url')}
      <h2>Education</h2>
      {select('school', 'School', ['Example Institute of Technology', 'Sample State University', 'Other'], true)}
      {select('degree', 'Degree', ["Bachelor's Degree", "Master's Degree", 'Doctorate', 'Other'], true)}
      {text('discipline', 'Discipline', false)}
      {text('gpa', 'GPA', false)}
      {select('gradYear', 'Graduation Year', ['2025', '2026', '2027', '2028', '2029'], true)}
      <h2>Questions</h2>
      {select('heard', 'How did you hear about this job?', ['LinkedIn', 'Campus placement cell', 'Referral', 'Other'], true)}
      <fieldset className="field">
        <legend>Are you legally authorized to work in India?*</legend>
        {['Yes', 'No'].map((o) => (
          <label key={o} style={{ marginRight: 12 }}>
            <input type="radio" name="authorized" value={o} checked={s.authorized === o} onChange={set('authorized')} required /> {o}
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor="why">Why do you want to work at Acme Robotics?</label>
        <textarea id="why" name="why" value={s.why} onChange={set('why')} />
      </div>
      <h2>Voluntary self-identification</h2>
      {select('gender', 'Gender', ['Male', 'Female', 'Decline to self-identify'], false)}
      <button type="submit">Submit application</button>
      <pre id="state">{JSON.stringify({ ...s, submitted })}</pre>
    </form>
  );
}

createRoot(document.getElementById('root')).render(<App />);
