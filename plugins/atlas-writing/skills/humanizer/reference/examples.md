# Examples

Two worked rewrites, for when a pattern is clear and its fix is not. Each pattern has its own before/after in its file.

## Voice: Clean but soulless, versus a pulse

Removing AI patterns does not give a text a voice. Both versions are free of banned vocabulary. Only one sounds like a person who did the work.

> Before (clean but soulless): The experiment produced interesting results. The agents generated 3 million lines of code. Some developers were impressed while others were skeptical. The implications remain unclear.
>
> After (has a pulse): The agents wrote three million lines of code overnight while the humans slept. Half the dev community called it the end of software engineering and the other half spent the morning explaining why generated line count measures nothing. Both camps have a point, which is the least satisfying place to land. I have run swarms overnight and read the diff in the morning: most of it is scaffolding, and the parts that are wrong take longer to find than they would have taken to write.

## Full transformation

> Before (AI-sounding):
>
> Great question! Here is an essay on this topic. I hope this helps!
>
> AI-assisted coding serves as an enduring testament to the transformative potential of large language models, marking a pivotal moment in the evolution of software development. In today's rapidly evolving technological landscape, these groundbreaking tools—nestled at the intersection of research and practice—are reshaping how engineers ideate, iterate, and deliver, underscoring their vital role in modern workflows.
>
> - 💡 **Speed:** Code generation is significantly faster, reducing friction and empowering developers.
> - 🚀 **Quality:** Output quality has been enhanced through improved training, contributing to higher standards.
> - ✅ **Adoption:** Usage continues to grow, reflecting broader industry trends.
>
> In conclusion, the future looks bright. Exciting times lie ahead as we continue this journey toward excellence. Let me know if you'd like me to expand on any section!

> After (humanized):
>
> AI coding assistants speed up some tasks. In a 2024 study by Google, developers using Codex completed simple functions 55% faster than a control group, but showed no improvement on debugging or architectural decisions.
>
> The tools are good at boilerplate: config files, test scaffolding, the fourth CRUD endpoint that looks like the previous three. They are bad at knowing when they are wrong. I have mass-accepted suggestions that compiled, passed lint, and still did the wrong thing because I stopped reading.
>
> The tools earn their place and they need supervision. Without a test suite you cannot tell whether a suggestion is right, which was already true before Copilot shipped. The assistant just produces wrong code faster than you used to.

The rewrite removes patterns 1, 3, 4, 7, 8, 10, 13, 15, 17, 19, 21 and 24, and puts a named study and a first-person observation where the claims were.
