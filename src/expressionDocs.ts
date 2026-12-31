/**
 * Signatures and one-line descriptions for RRF expression functions and named constants, for hover and parameter hints.
 * GENERATED from `@duet3d/monacotokens@3.7.0` (`dist/expressions/expressions.json`, (c) Duet3D, LGPL-2.1, used here under
 * GPL-3.0-or-later as LGPL-2.1 section 3 permits). Which names EXIST is still `dwc-gcode-core`'s call.
 */

/** name -> [syntax, description] */
export const FUNCTION_DOCS: Readonly<Record<string, readonly [string, string]>> = {
	"abs": ["abs(x)", "Absolute value of x"],
	"acos": ["acos(x)", "Arc cosine of x (radians)"],
	"asin": ["asin(x)", "Arc sine of x (radians)"],
	"atan": ["atan(x)", "Arc tangent of x (radians)"],
	"atan2": ["atan2(y, x)", "Arc tangent of y/x taking the sign of both into account (radians)"],
	"ceil": ["ceil(x)", "Smallest integer not less than x (returns int if it fits in 32 bits, else float)"],
	"cos": ["cos(x)", "Cosine of x (radians)"],
	"datetime": ["datetime(s)", "Convert seconds-since-epoch to DateTime, or a \"yyyy-mm-ddThh:mm:ss\" string to DateTime"],
	"degrees": ["degrees(x)", "Convert radians to degrees"],
	"drop": ["drop(array, n)", "Return array or string without its first n elements"],
	"exists": ["exists(name)", "True if the object-model variable exists and is not null"],
	"exp": ["exp(x)", "Natural exponent e^x"],
	"fileexists": ["fileexists(path)", "True if the given file exists on the SD card"],
	"fileread": ["fileread(path, skip, count, sep)", "Read count elements from a CSV-like file, skipping the first skip elements, using sep as separator"],
	"find": ["find(haystack, needle)", "Index of the first occurrence of needle (char or string) in haystack, -1 if not found"],
	"floor": ["floor(x)", "Largest integer not greater than x (returns int if it fits in 32 bits, else float)"],
	"isnan": ["isnan(x)", "True if x is Not-a-Number"],
	"log": ["log(x)", "Natural logarithm of x"],
	"max": ["max(a, b, ...)", "Largest of the given values (NaN if any argument is NaN)"],
	"min": ["min(a, b, ...)", "Smallest of the given values (NaN if any argument is NaN)"],
	"mod": ["mod(a, b)", "Remainder of a divided by b"],
	"pow": ["pow(base, exp)", "base raised to the power exp"],
	"radians": ["radians(x)", "Convert degrees to radians"],
	"random": ["random(max)", "Random integer in [0, max-1]; max must be >= 1"],
	"round": ["round(x)", "Round x to nearest integer (rounds to even when exactly halfway); returns int if it fits in 32 bits, else float"],
	"sin": ["sin(x)", "Sine of x (radians)"],
	"sqrt": ["sqrt(x)", "Square root of x"],
	"square": ["square(x)", "x * x"],
	"take": ["take(array, n)", "Return the first n elements of array or string"],
	"tan": ["tan(x)", "Tangent of x (radians)"],
	"vector": ["vector(n, value)", "Build an array of n elements each initialised to value"],
};

export const CONSTANT_DOCS: Readonly<Record<string, readonly [string, string]>> = {
	"true": ["true", "Boolean true"],
	"false": ["false", "Boolean false"],
	"null": ["null", "Null reference"],
	"pi": ["pi", "Mathematical constant pi (3.14159265...)"],
	"iterations": ["iterations", "Number of completed iterations of the innermost while loop (0 during first iteration)"],
	"line": ["line", "Line number of the currently executing command"],
	"result": ["result", "0 if the last G-/M-/T-code succeeded, 1 = warning, >= 2 = error, -1 = blocking M291 cancelled or timed out"],
	"input": ["input", "Value entered in the last M291 input dialog (modes 4-7)"],
};
