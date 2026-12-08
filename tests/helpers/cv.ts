import { loadCv } from '../../src/pipeline/cv';

/** Shared OpenCV instance for all tests (loading takes a few seconds). */
export const getCv = loadCv;
