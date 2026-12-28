/* OpenLeague: GCC merges sinf(x) + cosf(x) into sincosf(x). Route it to the portable sinf/cosf so the
 * result is identical to separate calls on every platform. */
float sinf(float);
float cosf(float);
void sincosf(float x, float* s, float* c) { *s = sinf(x); *c = cosf(x); }
