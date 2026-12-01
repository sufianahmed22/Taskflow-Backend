import mongoose from 'mongoose';

// Given after the password was right but the second step is still missing. Short-lived, limited tries.
const loginTicketSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    ticketHash: { type: String, required: true, unique: true },
    attempts: { type: Number, default: 0 },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
loginTicketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LoginTicket = mongoose.model('LoginTicket', loginTicketSchema);
