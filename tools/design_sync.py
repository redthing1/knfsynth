# /// script
# dependencies = ["numpy==2.5.5", "scipy==1.18.1"]
# ///
"""Fit the continuous low-pass impulse used at oscillator resets.

Optional offline experiment. The normal build uses the short Fourier series
in sync_kernel.cpp directly. This prints a replacement and its measured error.
"""

import numpy as np
from scipy import optimize, signal


length = 32
bins = length // 2 - 1


def make_seed():
    density = 64
    symmetric = signal.firwin(
        length * density + 1,
        .4,
        window=("kaiser", 8.6),
        fs=density,
    )
    h = signal.minimum_phase(symmetric, method="homomorphic", half=False)
    h *= density / h.sum()

    c = np.fft.rfft(h[:-1])[:bins + 1] / (len(h) - 1)
    c[0] = 1 / length
    c[1:] /= -2 * sum(c[1:].real) * length
    return np.r_[c[1:].real, c[1:].imag]


def transform(frequencies):
    # continuous transform of each finite-duration complex exponential
    offsets = length * frequencies[:, None] - np.arange(-bins, bins + 1)
    responses = length * np.sinc(offsets) * np.exp(-1j * np.pi * offsets)
    positive = responses[:, bins + 1:]
    negative = responses[:, bins - 1::-1]
    real = positive + negative
    imaginary = 1j * (positive - negative)
    return responses[:, bins] / length, np.hstack([real, imaginary])


def fit():
    # the DC coefficient fixes the integral. eliminate the last real
    # coefficient to enforce zero endpoints on the impulse.
    matrix = np.delete(np.eye(2 * bins), bins - 1, axis=1)
    matrix[bins - 1, :bins - 1] = -1
    constant = np.zeros(2 * bins)
    constant[bins - 1] = -1 / (2 * length)
    initial = np.delete(make_seed(), bins - 1)

    passed = np.linspace(0, .38, 140)
    stopped = np.r_[np.linspace(.5, .7, 130), np.linspace(.7, 1.5, 80)]
    dc, modes = transform(np.r_[passed, stopped])
    dc += modes @ constant
    modes = modes @ matrix
    target = np.r_[np.ones(len(passed)), np.zeros(len(stopped))]
    weights = np.where(target, 1 / .012, 1 / 1.e-5)

    # increase the error norm gradually to reduce isolated peaks.
    for power in [1., 2., 4.]:
        def residual(x, jacobian=False):
            response = dc + modes @ x
            magnitude = np.maximum(abs(response), 1.e-13)
            error = (magnitude - target) * weights
            factor = abs(error) ** (power - 1)
            if not jacobian:
                return np.r_[error * factor, .03 * (x - initial)]

            derivative = np.real(modes * (response.conj() / magnitude)[:, None])
            return np.vstack([
                derivative * (weights * power * factor)[:, None],
                .03 * np.eye(len(x)),
            ])

        solution = optimize.least_squares(
            residual, initial, jac=lambda x: residual(x, True), max_nfev=500
        )
        initial = solution.x
    return matrix @ initial + constant


if __name__ == "__main__":
    coeff = fit()
    for term in coeff[:bins] + 1j * coeff[bins:]:
        print("    {%+.16g, %+.16g}," % (2 * term.real, 2 * term.imag))

    f = np.arange(0, 2, .0001)
    dc, modes = transform(f)
    h = dc + modes @ coeff
    gain = 20 * np.log10(abs(h))
    delay = -np.angle(h[1] / h[0]) / (2 * np.pi * f[1])
    print("Max passband deviation %.6f dB" % max(abs(gain[f <= .38])))
    print("Peak stopband %.6f dB" % max(gain[f >= .5]))
    print("DC group delay %.5f samples" % delay)
