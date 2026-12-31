import mongoose, { Schema, Document } from 'mongoose';

export interface IAlertPreference extends Document {
  userId: mongoose.Types.ObjectId;
  whatsappEnabled: boolean;
  whatsappNumber: string;
  smsEnabled: boolean;
  smsNumber: string;
  pushEnabled: boolean;
  bilingualMode: 'both' | 'en' | 'hi';
  cooldownMinutes: number;
  createdAt: Date;
  updatedAt: Date;
}

const AlertPreferenceSchema = new Schema<IAlertPreference>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    whatsappEnabled: { type: Boolean, default: true },
    whatsappNumber: { type: String, default: '' },
    smsEnabled: { type: Boolean, default: false },
    smsNumber: { type: String, default: '' },
    pushEnabled: { type: Boolean, default: true },
    bilingualMode: { type: String, enum: ['both', 'en', 'hi'], default: 'both' },
    cooldownMinutes: { type: Number, default: 10, min: 1, max: 1440 },
  },
  { timestamps: true }
);

export const AlertPreference = mongoose.model<IAlertPreference>('AlertPreference', AlertPreferenceSchema);
