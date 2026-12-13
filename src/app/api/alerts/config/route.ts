import { NextResponse } from 'next/server';
import { getAlertStoreMode } from '@/lib/server/alertScheduleStore';
import { getNotificationEnvStatus } from '@/lib/server/notificationSender';

export async function GET() {
  const status = getNotificationEnvStatus();
  return NextResponse.json({
    ...status,
    cronStoreMode: getAlertStoreMode(),
  });
}
