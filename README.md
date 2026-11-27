# makefun-png-squeeze

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/rinayesi3-lab/makefun-png-squeeze/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/rinayesi3-lab/makefun-png-squeeze/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

Entry for make.fun's [Squeeze screenshots into the smallest PNG, 27 November 2026](https://make.fun/bounty/png-squeeze-01-run-20261127) bounty: every screenshot rewritten losslessly as the smallest PNG it finds, in plain JavaScript with no dependencies.

## How it works

1. **Forms** (`forms.mjs`): palette when the image has at most 256 colours (transparent entries first so tRNS stays short; ordered by count, luminance or hue), grey or grey+alpha when every pixel is grey, RGB, or RGBA; a single fully transparent colour becomes a tRNS key instead of an alpha channel. Fully transparent pixels keep their colour, so every RGBA value decodes exactly.
2. **Filters**: each form is filtered every row by one fixed filter (none, Sub, Up, Average, Paeth) and per row by the minimum-sum and minimum-entropy heuristics; every candidate is screened with zlib and the smallest kept.
3. **Deflate** (`deflate.mjs`): the winner's rows are compressed with an optimal-parsing encoder in the manner of zopfli: hash-chain match finding, a shortest path over the bytes under an iterated entropy cost model, the LZ77 stream split into blocks, each block re-optimised under its own model and written with length-limited (package-merge) Huffman codes.
4. **Check**: every answer is decoded again and compared pixel by pixel with the screenshot before it is written; on any mismatch zlib's own stream is written instead.

Deterministic: the work done depends only on the image, never on the clock.

## Run

```
mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22+, nothing to install.

## License

MIT
