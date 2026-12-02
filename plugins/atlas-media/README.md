# atlas-media

Still images, diagrams and short videos for a project's content.

## Skills

| Skill | What it does | Example request |
| --- | --- | --- |
| `images` | Composes prompts for AI image generators and processes existing images: crop, background removal, polish, web optimization | "Make a hero image for the launch post" |
| `diagrams` | Renders architecture diagrams, flowcharts and comparisons to PNG from HTML and CSS | "Draw an architecture diagram of the ingest pipeline" |
| `video` | Builds 8 to 15 second loops (MP4 and GIF) with Remotion, and 20 to 60 second launch films | "Animate the before and after for the post" |

## Install

```bash
claude plugin install atlas-media --marketplace alvarogar4/atlas
```

This adds the Atlas marketplace first when you have not added it yet. Inside a session, once it is added: `/plugin install atlas-media@atlas-marketplace`.

## Works best with

For a project's assets, the three skills read its `marketing/visual-identity.md` for colours and style. You define that file with `atlas-marketing:brand`. Without it, each skill asks you for colours and style before it starts. A diagram or video that belongs to no project uses default colours, or the colours your request gives, and asks nothing about them.

The `video` skill uses `atlas-writing` for film copy: it writes the captions under the humanizer's rules and gets a lint report on the storyboard. Without it, the film guide's own copy rules still apply.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md

Upgrading from 3.x and configuration: https://github.com/alvarogar4/atlas#upgrading-from-3x
