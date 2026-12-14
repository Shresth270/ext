// The single source of truth for every registration and application.
//
// Design notes
// - One profile per user, embedded sub-documents. The arrays (employment,
//   languages, aircraft...) are small and always read together with the
//   profile, so embedding avoids extra queries.
// - Dates are "YYYY-MM-DD" strings so they never shift with time zones.
// - Yes/No answers are Boolean with `null` meaning "not answered yet".
//   The mapper treats null as "ask the user", never as "No".
// - Money is stored in whole rupees (Number). Fixed pay, variable pay,
//   current CTC and expected CTC are separate fields and are never derived
//   from one another.
const mongoose = require('mongoose');
const { ISO_RE } = require('../utils/dates');

const { Schema } = mongoose;
const isoDate = {
  type: String,
  default: null,
  validate: { validator: (v) => v === null || v === '' || ISO_RE.test(v), message: 'Use YYYY-MM-DD' },
};
const yesNo = { type: Boolean, default: null };
const money = { type: Number, min: 0, default: null };
const proficiency = { type: String, trim: true, default: null };

const employmentSchema = new Schema(
  {
    company: { type: String, trim: true, required: true },
    designation: { type: String, trim: true, default: null },
    department: { type: String, trim: true, default: null },
    industry: { type: String, trim: true, default: null },
    country: { type: String, trim: true, default: null },
    state: { type: String, trim: true, default: null },
    city: { type: String, trim: true, default: null },
    startDate: isoDate,
    endDate: isoDate,
    currentlyWorking: { type: Boolean, default: false },
    skills: [{ type: String, trim: true }],
    responsibilities: { type: String, trim: true, default: null },
    achievements: { type: String, trim: true, default: null },
  },
  { _id: true }
);

const languageSchema = new Schema({
  language: { type: String, trim: true, required: true },
  variant: { type: String, trim: true, default: null },
  speaking: proficiency,
  reading: proficiency,
  writing: proficiency,
});

const projectSchema = new Schema({
  name: { type: String, trim: true, required: true },
  description: { type: String, trim: true, default: null },
  technologies: [{ type: String, trim: true }],
  url: { type: String, trim: true, default: null },
});

const certificationSchema = new Schema({
  name: { type: String, trim: true, required: true },
  issuer: { type: String, trim: true, default: null },
  date: isoDate,
});

const skillSchema = new Schema({
  name: { type: String, trim: true, required: true },
  proficiency: proficiency,
});

const cadetEvaluationSchema = new Schema({
  assessmentStage: { type: String, trim: true, default: null },
  ftoName: { type: String, trim: true, default: null },
  lastAttemptDate: isoDate,
  attempts: { type: Number, min: 0, default: null },
  result: { type: String, trim: true, default: null },
});

const aircraftSchema = new Schema({
  aircraftType: { type: String, trim: true, default: null },
  aircraftName: { type: String, trim: true, default: null },
  mtowKg: { type: Number, min: 0, default: null },
  captainHours: { type: Number, min: 0, default: null },
  copilotHours: { type: Number, min: 0, default: null },
  totalHours: { type: Number, min: 0, default: null },
});

const profileSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },

    personal: {
      salutation: { type: String, trim: true, default: null },
      firstName: { type: String, trim: true, default: null },
      middleName: { type: String, trim: true, default: null },
      lastName: { type: String, trim: true, default: null },
      fullLegalName: { type: String, trim: true, default: null },
      // Only used when the user typed it AND ticked "use for declarations".
      aadhaarName: { type: String, trim: true, default: null },
      aadhaarNameConfirmed: { type: Boolean, default: false },
      dateOfBirth: isoDate,
      gender: { type: String, trim: true, default: null },
      nationality: { type: String, trim: true, default: null },
      maritalStatus: { type: String, trim: true, default: null },
      restartingAfterCareerBreak: yesNo,
    },

    contact: {
      email: { type: String, trim: true, lowercase: true, default: null },
      emailVerified: { type: Boolean, default: false },
      phoneCountryCode: { type: String, trim: true, default: null }, // e.g. "+91"
      phone: { type: String, trim: true, default: null }, // national number, digits
      alternatePhoneCountryCode: { type: String, trim: true, default: null },
      alternatePhone: { type: String, trim: true, default: null },
      linkedinUrl: { type: String, trim: true, default: null },
      portfolioUrl: { type: String, trim: true, default: null },
    },

    address: {
      country: { type: String, trim: true, default: null }, // country of residence
      state: { type: String, trim: true, default: null },
      city: { type: String, trim: true, default: null },
      postalCode: { type: String, trim: true, default: null },
    },

    // Sensitive. Used only when a form asks, and only after user confirmation.
    disability: {
      hasDisability: yesNo,
      type: { type: String, trim: true, default: null },
      percentage: { type: Number, min: 0, max: 100, default: null },
      issuingAuthority: { type: String, trim: true, default: null },
      certificateDate: isoDate,
      certificateNumber: { type: String, trim: true, default: null }, // certificate or UDID number
    },

    professional: {
      currentCompany: { type: String, trim: true, default: null },
      currentDesignation: { type: String, trim: true, default: null },
      currentDepartment: { type: String, trim: true, default: null },
      currentIndustry: { type: String, trim: true, default: null },
      employmentStatus: {
        type: String,
        enum: [null, 'EMPLOYED', 'SERVING_NOTICE', 'BETWEEN_JOBS', 'FREELANCE', 'STUDENT'],
        default: null,
      },
      totalExperienceMonths: { type: Number, min: 0, default: null },
      relevantExperienceMonths: { type: Number, min: 0, default: null },
      employmentStartDate: isoDate, // start date at the current employer
    },

    employmentHistory: [employmentSchema],
    projects: [projectSchema],

    compensation: {
      currency: { type: String, default: 'INR' },
      currentFixedAnnual: money,
      currentVariableAnnual: money,
      currentCtc: money,
      expectedCtc: money,
      otherBenefits: { type: String, trim: true, default: null },
    },

    notice: {
      servingNotice: yesNo,
      noticePeriodDays: { type: Number, min: 0, default: null },
      noticeStartDate: isoDate,
      lastWorkingDay: isoDate,
      earliestJoiningDate: isoDate,
    },

    preferences: {
      targetTitles: [{ type: String, trim: true }],
      targetIndustries: [{ type: String, trim: true }],
      preferredCompanies: [{ type: String, trim: true }],
      preferredLocations: [{ type: String, trim: true }],
      willingToRelocate: yesNo,
      workMode: { type: String, enum: [null, 'REMOTE', 'HYBRID', 'ONSITE', 'ANY'], default: null },
      expectedCompensationNote: { type: String, trim: true, default: null },
      noticePreference: { type: String, trim: true, default: null },
    },

    languages: [languageSchema],

    additional: {
      professionalAchievements: { type: String, trim: true, default: null },
      extracurricularAcademicProfessional: { type: String, trim: true, default: null },
      hobbiesInterests: { type: String, trim: true, default: null },
    },
    certifications: [certificationSchema],
    skills: [skillSchema],

    aviation: {
      isCadetApplicant: { type: Boolean, default: false },
      isExperiencedPilot: { type: Boolean, default: false },
      cadetEvaluations: [cadetEvaluationSchema],
      aircraft: [aircraftSchema],
    },
  },
  { timestamps: true }
);

profileSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('ProfessionalProfile', profileSchema);
