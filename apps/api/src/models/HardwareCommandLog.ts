import mongoose, { Schema, Document } from 'mongoose';

export interface IHardwareCommandLog extends Document {
  userId?: mongoose.Types.ObjectId;
  farmId?: mongoose.Types.ObjectId;
  zoneId: string;
  zoneName?: string;
  actuatorId: string;
  valveState: 'OPEN' | 'CLOSED';
  pumpState: 'RUNNING' | 'OFF';
  gateStatus: string;
  confidenceBand: string;
  reliabilityScore: number;
  sensorDisagreementStatus?: string;
  manualCheckRequired: boolean;
  manualCheckedByUser: boolean;
  manualCheckNote?: string;
  blockedBy?: string | null;
  reason: {
    en: string;
    hi: string;
  };
  dispatchChannel: 'MQTT_RELAY' | 'WEBHOOK' | 'SANDBOX_SIMULATOR';
  createdAt: Date;
}

const HardwareCommandLogSchema = new Schema<IHardwareCommandLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm' },
    zoneId: { type: String, required: true },
    zoneName: { type: String },
    actuatorId: { type: String, required: true },
    valveState: { type: String, enum: ['OPEN', 'CLOSED'], required: true },
    pumpState: { type: String, enum: ['RUNNING', 'OFF'], required: true },
    gateStatus: { type: String, required: true },
    confidenceBand: { type: String, required: true },
    reliabilityScore: { type: Number, required: true },
    sensorDisagreementStatus: { type: String },
    manualCheckRequired: { type: Boolean, default: false },
    manualCheckedByUser: { type: Boolean, default: false },
    manualCheckNote: { type: String },
    blockedBy: { type: String, default: null },
    reason: {
      en: { type: String, required: true },
      hi: { type: String, required: true },
    },
    dispatchChannel: {
      type: String,
      enum: ['MQTT_RELAY', 'WEBHOOK', 'SANDBOX_SIMULATOR'],
      default: 'SANDBOX_SIMULATOR',
    },
  },
  { timestamps: true }
);

HardwareCommandLogSchema.index({ zoneId: 1, createdAt: -1 });

export const HardwareCommandLog = mongoose.model<IHardwareCommandLog>(
  'HardwareCommandLog',
  HardwareCommandLogSchema
);
