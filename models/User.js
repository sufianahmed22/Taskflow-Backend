import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide your name'],
      trim: true,
      maxlength: [50, 'Name cannot exceed 50 characters'],
    },
    email: {
      type: String,
      required: [true, 'Please provide your email address'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,
        'Please provide a valid email address',
      ],
    },
    password: {
      type: String,
      required: function () {
        return !this.googleId;
      },
      minlength: [8, 'Password must be at least 8 characters'],
      select: false,
    },
    googleId: {
      type: String,
      sparse: true,
      unique: true,
    },
    // True only when ownership of the email address has been proven (currently: Google sign-in).
    emailVerified: {
      type: Boolean,
      default: false,
    },
    // Set whenever a password changes. Logins made before this moment stop working.
    passwordChangedAt: { type: Date },
    avatar: {
      type: String,
      default: '',
    },
    bio: {
      type: String,
      default: '',
      maxlength: [200, 'Bio cannot exceed 200 characters'],
    },
    isSuperAdmin: {
      type: Boolean,
      default: false,
    },
    points: {
      type: Number,
      default: 100,
      min: [0, 'Points cannot be negative'],
    },
    accountType: {
      type: String,
      enum: ['owner', 'member'],
      default: 'owner',
    },
    // True while two-step sign-in is on (the secrets live in the TwoFactor collection)
    twoFactorEnabled: { type: Boolean, default: false },
    // Hide me from the workspace leaderboards (I still see my own points)
    leaderboardOptOut: { type: Boolean, default: false },
    // Where the person is, so the daily summary arrives at 08:00 their time. Learned from the browser.
    timeZone: { type: String, default: 'UTC', maxlength: 64 },
    // Local date (YYYY-MM-DD) of the last daily summary, so it is never sent twice in one day
    lastDigestDate: { type: String, default: '' },
    // Monday summary for Owners. Not set = on (the default); false = the Owner switched it off.
    weeklySummary: { type: Boolean },
    // Email choices per group of notifications: 'instant' | 'daily' | 'off'.
    // Only the person's own choices are stored; the defaults live in utils/notificationPrefs.js.
    notificationPrefs: {
      assignments: { type: String, enum: ['instant', 'daily', 'off'] },
      reviews: { type: String, enum: ['instant', 'daily', 'off'] },
      flags: { type: String, enum: ['instant', 'daily', 'off'] },
      mentions: { type: String, enum: ['instant', 'daily', 'off'] },
      comments: { type: String, enum: ['instant', 'daily', 'off'] },
      other: { type: String, enum: ['instant', 'daily', 'off'] },
    },
  },
  {
    timestamps: true,
  }
);

// Enforce single SuperAdmin limit
userSchema.pre('save', async function () {
  if (this.isSuperAdmin && (this.isModified('isSuperAdmin') || this.isNew)) {
    const existingSuperAdmin = await mongoose
      .model('User')
      .findOne({ isSuperAdmin: true, _id: { $ne: this._id } });
    if (existingSuperAdmin) {
      throw new Error('Only one SuperAdmin is permitted in the system.');
    }
  }
});

// Hash password before saving if modified
userSchema.pre('save', async function () {
  if (!this.isModified('password') || !this.password) return;

  if (!this.isNew) this.passwordChangedAt = new Date();
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare password helper method
// Returns false (never throws) for Google-only accounts that have no password hash.
userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.password || typeof candidatePassword !== 'string' || !candidatePassword) {
    return false;
  }
  return bcrypt.compare(candidatePassword, this.password);
};

export const User = mongoose.model('User', userSchema);
