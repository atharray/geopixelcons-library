# Ghost++ library performance audit

Baseline commit `4ea48ca` (preview 8). Tests ran in headless Edge with synthetic data. They isolate Ghost++ from site traffic, map downloads, other scripts and the browser's download dialog. The results cannot establish the duration of a live page freeze.

## Shared library and Export selected

Median milliseconds across three runs per revision. The last column measures the largest gap between 5 ms timer ticks during export, including the final synchronous work. It indicates responsiveness and includes scheduler delay.

| Templates | Shared load before → after | Export before → after | Largest export gap before → after |
| ---: | ---: | ---: | ---: |
| 1 | 29 → 28 | 32 → 38 | 13 → 6 |
| 12 | 313 → 195 | 516 → 256 | 118 → 6 |
| 36 | 815 → 620 | 1,205 → 843 | 179 → 7 |

For each run, generate 36 distinct 544 × 770 opaque PNGs with roughly 2,048 colors, varying a corner for each image. Pass the first 1, 12 and 36 stored records to the shared library loader with an empty decode cache and no saved state. Time loading separately from image generation. Give every template a position and time bulk export through JSON Blob creation with the download click suppressed. Parse the output outside the timing window and check row order and hashes. The 36-image file was 42.7 MB on both revisions.

Shared loading previously started a worker per image. Reusing one worker saves startup costs and isolates loading from interactive import cancellation. Decoding still scales with total pixels. The decode stage alone showed no long timer gaps.

The export contains full PNGs with position headers and base64 data. Previously the page reconstructed pixels, hashed buffers, and serialized every image together. Two workers now encode complete rows and the page assembles their Blobs in selection order. This avoids a library-sized JavaScript string. A single small export can cost a few extra milliseconds to start a worker. Browsers blocking workers use the slower fallback, also tested with three images.

## Larger library and rendering

A separate single run seeded 36 distinct 1,280 × 1,280 PNGs into the shared IndexedDB store. Loading the library took 2,128 → 1,788 ms. Both versions kept the largest timer gap under 7 ms during that stage.

Rendering the closed library took 28 → 9 ms. It built 36 → 0 grid cards. Opening the library produced all 36 cards. WebGL resource preparation with one of the 36 positioned templates in view took 39 → 2 ms and allocated 36 → 1 resource sets. These are isolated measurements of CPU time submitting work, not GPU completion times. Previously the renderer checked the viewport after uploading textures. Existing textures remain available while panning.

For live validation, reload with Ghost++ enabled and its window closed, pan to a previously offscreen template, open the library, then export the same selection. Check map responsiveness during export and verify the downloaded file in a separate test profile.
