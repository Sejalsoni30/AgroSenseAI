import mongoose, { Schema, Document } from 'mongoose';

export interface IAlertChannelDelivery {
  channel: 'whatsapp' | 'sms' | 'push';
  status: 'SENT' | 'SIMULATED_SANDBOX' | 'DISPATCHED_TO_CLIENT' | 'SKIPPED' | 'FAILED';
  recipient: string;
  provider: string;
  renderedBody: string;
  providerMessageId?: string;
  error?: string;
}

export interface IAlertLog extends Document {
  userId?: mongoose.Types.ObjectId;
  farmId?: mongoose.Types.ObjectId;
  zoneId: string;
  zoneName?: string;
  triggerType: 'WILTING_POINT_PROXIMITY' | 'LOW_DRS' | 'SAFE_ABSTENTION' | 'TEST_ALERT' | string;
  severity: 'critical' | 'warning' | 'info';
  title: {
    en: string;
    hi: string;
  };
  message: {
    en: string;
    hi: string;
  };
  channels: IAlertChannelDelivery[];
  metrics?: Record<string, any>;
  acknowledged: boolean;
  acknowledgedAt?: Date;
  createdAt: Date;
}

const ChannelDeliverySchema = new Schema<IAlertChannelDelivery>(
  {
    channel: { type: String, enum: ['whatsapp', 'sms', 'push'], required: true },
    status: {
      type: String,
      enum: ['SENT', 'SIMULATED_SANDBOX', 'DISPATCHED_TO_CLIENT', 'SKIPPED', 'FAILED'],
      required: true,
    },
    recipient: { type: String, default: '' },
    provider: { type: String, default: 'internal' },
    renderedBody: { type: String, default: '' },
    providerMessageId: { type: String },
    error: { type: String },
  },
  { _id: false }
);

const AlertLogSchema = new Schema<IAlertLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    farmId: { type: Schema.Types.ObjectId, ref: 'Farm' },
    zoneId: { type: String, required: true },
    zoneName: { type: String },
    triggerType: { type: String, required: true },
    severity: { type: String, enum: ['critical', 'warning', 'info'], default: 'warning' },
    title: {
      en: { type: String, required: true },
      hi: { type: String, required: true },
    },
    message: {
      en: { type: String, required: true },
      hi: { type: String, required: true },
    },
    channels: { type: [ChannelDeliverySchema], default: [] },
    metrics: { type: Schema.Types.Mixed },
    acknowledged: { type: Boolean, default: false },
    acknowledgedAt: { type: Date },
  },
  { timestamps: true }
);

AlertLogSchema.index({ zoneId: 1, triggerType: 1, createdAt: -1 });
AlertLogSchema.index({ userId: 1, createdAt: -1 });

export const AlertLog = mongoose.model<IAlertLog>('AlertLog', AlertLogSchema);
