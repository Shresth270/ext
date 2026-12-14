// Validation for the central professional profile. Every section is
// optional in an update, but values inside a section are type-checked.
const { z } = require('zod');
const { isoDate, optText, yesNo, money, count } = require('./common');

const date = isoDate.optional();
const phoneDigits = z
  .union([z.string().regex(/^[0-9 ()-]{4,20}$/, 'Digits only'), z.literal(''), z.null()])
  .optional()
  // undefined (not sent) must stay undefined so a partial update never clears it
  .transform((v) => (v === undefined ? undefined : v ? v.replace(/\D/g, '') : null));
const callingCode = z
  .union([z.string().regex(/^\+?[0-9]{1,4}$/, 'Use a calling code like +91'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v ? (v.startsWith('+') ? v : `+${v}`) : null));
const list = z.array(z.string().trim().min(1).max(120)).max(50).optional();

const personal = z.object({
  salutation: optText(20),
  firstName: optText(80),
  middleName: optText(80),
  lastName: optText(80),
  fullLegalName: optText(200),
  aadhaarName: optText(200),
  aadhaarNameConfirmed: z.boolean().optional(),
  dateOfBirth: date,
  gender: optText(40),
  nationality: optText(80),
  maritalStatus: optText(40),
  restartingAfterCareerBreak: yesNo,
});

const contact = z.object({
  email: z
    .union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
  phoneCountryCode: callingCode,
  phone: phoneDigits,
  alternatePhoneCountryCode: callingCode,
  alternatePhone: phoneDigits,
  linkedinUrl: optText(300),
  portfolioUrl: optText(300),
});

const address = z.object({
  country: optText(80),
  state: optText(80),
  city: optText(80),
  postalCode: optText(20),
});

const disability = z.object({
  hasDisability: yesNo,
  type: optText(120),
  percentage: z.union([z.number().min(0).max(100), z.null()]).optional(),
  issuingAuthority: optText(200),
  certificateDate: date,
  certificateNumber: optText(60),
});

const professional = z.object({
  currentCompany: optText(120),
  currentDesignation: optText(120),
  currentDepartment: optText(120),
  currentIndustry: optText(120),
  employmentStatus: z.enum(['EMPLOYED', 'SERVING_NOTICE', 'BETWEEN_JOBS', 'FREELANCE', 'STUDENT']).nullable().optional(),
  totalExperienceMonths: count,
  relevantExperienceMonths: count,
  employmentStartDate: date,
});

const employment = z.object({
  _id: z.string().optional(),
  company: z.string().trim().min(1).max(120),
  designation: optText(120),
  department: optText(120),
  industry: optText(120),
  country: optText(80),
  state: optText(80),
  city: optText(80),
  startDate: date,
  endDate: date,
  currentlyWorking: z.boolean().optional(),
  skills: list,
  responsibilities: optText(3000),
  achievements: optText(3000),
});

const compensation = z.object({
  currentFixedAnnual: money,
  currentVariableAnnual: money,
  currentCtc: money,
  expectedCtc: money,
  otherBenefits: optText(500),
});

const notice = z.object({
  servingNotice: yesNo,
  noticePeriodDays: count,
  noticeStartDate: date,
  lastWorkingDay: date,
  earliestJoiningDate: date,
});

const preferences = z.object({
  targetTitles: list,
  targetIndustries: list,
  preferredCompanies: list,
  preferredLocations: list,
  willingToRelocate: yesNo,
  workMode: z.enum(['REMOTE', 'HYBRID', 'ONSITE', 'ANY']).nullable().optional(),
  expectedCompensationNote: optText(300),
  noticePreference: optText(300),
});

const language = z.object({
  _id: z.string().optional(),
  language: z.string().trim().min(1).max(60),
  variant: optText(60),
  speaking: optText(40),
  reading: optText(40),
  writing: optText(40),
});

const additional = z.object({
  professionalAchievements: optText(5000),
  extracurricularAcademicProfessional: optText(5000),
  hobbiesInterests: optText(2000),
});

const certification = z.object({ _id: z.string().optional(), name: z.string().trim().min(1).max(200), issuer: optText(200), date });
const skill = z.object({ _id: z.string().optional(), name: z.string().trim().min(1).max(80), proficiency: optText(40) });
const project = z.object({
  _id: z.string().optional(),
  name: z.string().trim().min(1).max(200),
  description: optText(3000),
  technologies: list,
  url: optText(300),
});

const aviation = z.object({
  isCadetApplicant: z.boolean().optional(),
  isExperiencedPilot: z.boolean().optional(),
  cadetEvaluations: z
    .array(
      z.object({
        _id: z.string().optional(),
        assessmentStage: optText(120),
        ftoName: optText(200),
        lastAttemptDate: date,
        attempts: count,
        result: optText(80),
      })
    )
    .max(20)
    .optional(),
  aircraft: z
    .array(
      z.object({
        _id: z.string().optional(),
        aircraftType: optText(80),
        aircraftName: optText(80),
        mtowKg: count,
        captainHours: count,
        copilotHours: count,
        totalHours: count,
      })
    )
    .max(30)
    .optional(),
});

const profileUpdateBody = z.object({
  personal: personal.optional(),
  contact: contact.optional(),
  address: address.optional(),
  disability: disability.optional(),
  professional: professional.optional(),
  employmentHistory: z.array(employment).max(30).optional(),
  projects: z.array(project).max(30).optional(),
  compensation: compensation.optional(),
  notice: notice.optional(),
  preferences: preferences.optional(),
  languages: z.array(language).max(20).optional(),
  additional: additional.optional(),
  certifications: z.array(certification).max(50).optional(),
  skills: z.array(skill).max(100).optional(),
  aviation: aviation.optional(),
});

module.exports = { profileUpdateBody };
