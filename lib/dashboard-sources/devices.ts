/**
 * Devices data source (#468): the device sync reports the owner's Mac pushes
 * into dashboard storage. The push itself is the setter, handled by the
 * device ingest route; Studio reads it here.
 */
import { loadDevices } from "../owner-dashboard-devices.ts";

/** The latest device report from storage, as a dashboard section. */
export const getDevices = (bucket: R2Bucket | undefined) => loadDevices(bucket);
