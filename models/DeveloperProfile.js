import mongoose from 'mongoose';

const developerProfileSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      default: 'Sufian',
    },
    title: {
      type: String,
      required: true,
      trim: true,
      default: 'Full-Stack MERN & AI Systems Architect',
    },
    bio: {
      type: String,
      trim: true,
      default:
        'Passionate software engineer specialized in building high-performance, real-time web applications, scalable cloud backends, and collaborative enterprise platforms.',
    },
    avatar: {
      type: String,
      default: '',
    },
    skills: {
      type: [String],
      default: [
        'React 19',
        'Node.js',
        'Express v5',
        'MongoDB Atlas',
        'Socket.IO',
        'Tailwind CSS v4',
        'Vitest',
        'REST & Realtime Architecture',
      ],
    },
    github: {
      type: String,
      trim: true,
      default: 'https://github.com',
    },
    linkedin: {
      type: String,
      trim: true,
      default: 'https://linkedin.com',
    },
    portfolio: {
      type: String,
      trim: true,
      default: 'https://taskflow.dev',
    },
    email: {
      type: String,
      trim: true,
      default: 'superadmin@taskflow.dev',
    },
    availability: {
      type: String,
      trim: true,
      default: 'Available for High-Impact Projects',
    },
    location: {
      type: String,
      trim: true,
      default: 'Global / Remote',
    },
  },
  {
    timestamps: true,
  }
);

export const DeveloperProfile = mongoose.model(
  'DeveloperProfile',
  developerProfileSchema
);
