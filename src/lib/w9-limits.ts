/**
 * W-9 upload size limit, shared by the server and the public upload form (no server imports).
 *
 * The upload goes through a Vercel function, and Vercel refuses request bodies over 4.5 MB
 * before our code runs. 4 MB plus the multipart overhead the route allows (64 KB) stays
 * under that, so every file the form accepts can reach the route.
 */
export const W9_MAX_BYTES = 4 * 1024 * 1024;
export const W9_MAX_SIZE_LABEL = '4 MB';
export const W9_TOO_LARGE_MESSAGE = `The file is larger than ${W9_MAX_SIZE_LABEL}. Upload a smaller PDF or a lower-resolution photo.`;
