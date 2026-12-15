# What the owner asked for (verbatim, in order)

These are the owner's own words about the on-device AI. Every plan document must answer each of them, honestly. Where the evidence says a wish cannot be met as stated, say so plainly and give the closest achievable version.

## 1. The original ask
"I was wondering if you could also create train search Hugging Face for models like 1 billion or 2 billion, 3 billion parameter models that can run on like really, really cheap hardware. And I want you to train the model, and I want it to be called Sakura Small, developed by Charles Shaw. And pretty much what I want this to be is to be a native in-app AI assistant for Ultranote. I don't want Ultranote to be AI-centered, but I want this to be like a AI assistant that lives in Ultranote, is able to go through large data sets, is able to help kind of navigate the app, do stuff in the app, create notes or apps or whatever. And I want you to train this model specifically for this use case, right? And this model can't make mistakes. Like if I'm asking it to do stuff like create a app for me or help me with a project or whatever, it should be able to do it. So that means this model has to be excellent with tool calls. It has to be able to handle long contexts, especially for like large data sets and that kind of thing. And just do a lot of maybe run like a workflow that kind of researches into this idea to see if it's feasible and that kind of thing. And then I guess you can start developing it. But I want you to train this model. Don't just use like a Quen model or an open source model and rename it to Sakura Small. But I actually want you to do some training, and I want it to be called Sakura Small. I want it to refer to itself as that, and it's developed by myself, Charles Shaw, and stuff like that. But this cannot make it into production until it is verifiable and it is proven that it is actually good, right? Like that it will actually do a good job. It's not just like AI slop and AI BS kind of stuff, that's integrated into the product and stuff like that. I want you to do like, in-depth research on how you can make this as good as possible. And remember, use Rust as possible for speed and all of that kind of stuff and performance. And remember to make the UI, UX the best it can be, very premium. And thank you very much."

## 2. Newer base models
"The models have to be newer models, and I want you to do extensive research into the best models on Hugging Face currently that would be particularly interesting for this use case. Don't just use models from 2-3 years ago, but like more modern models that came out this year. Thank you."

## 3. Hardware default
"the default should be like 6 gb vram or laptops"

## 4. Native, not a chatbot
"Also, like I'm thinking for like just AI features, it can even just be like a smaller model where like the liquid, I don't know, just some like model that we can train. And like for example, like if I'm typing out, it's context aware. I want context to be like number one, but also performance as well, and accuracy. Like, can't make any mistakes, any dumb things, like gives me wrong data in spreadsheets or any of that kind of stuff. But I'm thinking like it could be more integrated into the app as a whole rather than like a side like chat bot kind of thing. Like I don't want it to be like a chat bot. You know what I mean? I want it to be more agentic and native in the app, if that makes sense. I don't really know how that would look, but maybe some extra research into that would be useful when planning this, as well as developing UltraNote 1.0."

## 5. Maximum intelligence, and careful integration
"With that in mind, can you also set up another workflow on how we can drive as much intelligence into this tiny model as possible? I think an ambitious goal would be to make a super small model, like a 1 or 2 billion parameter model, that beats like 20 billion parameter models in terms of raw intelligence. I think that would be pretty interesting, and if we can build that for Sakura Small, that would be pretty cool, I think. Yeah, so I think that this would include like complex mathematics as well as a lot of research into the topic. Take a look at research papers on all of this type of stuff and really plan out how you can make Sakura Small the best small model for UltraNote as possible. And also really do an in-depth like critic workflow as well that goes over all of the criticisms in AI apps, how like people just shove AI down your throat. We don't want to do that. We really want to be careful here on how we integrate AI. And yeah, we want to use it to the best of our ability. So thank you."

## Standing constraints from the owner and the project
- Ultranote 1.0 ships with no AI. Any 1.0 groundwork (code seams) needs the owner's approval first.
- Identity must be honest: Sakura Small is fine-tuned from an open base, credited in the model card and About. "Developed by Charles Shaw" refers to the fine-tune.
- There is no GPU in the development environment; training needs rented GPUs and an owner budget.
- Desktop app is the product (Tauri 2 + Rust workspace + React). Rust wherever possible.
- Perf targets of the 1.0 brief (docs/design/ULTRANOTE-1.0.md §5) must not regress: no idle CPU, Home ≤ 1.5 s, typing never delayed.

## Known tension to resolve explicitly
- The owner wants it to "refer to itself as Sakura Small", while the critic research says no persona, no assistant branding in the UI. Reconcile: where and how the name appears (model card, About, Settings, answers to "who are you"), and where it must not.
- "Can't make mistakes" is not achievable for any model; the plan must make wrong data structurally unable to reach the user's records (engine verification, preview, confirm, undo, abstention) and measure residual error honestly.
- "1-2B beats 20B in raw intelligence" vs the research verdict. State the honest claim we can make and the protocol to prove it.
- "Default 6 GB VRAM or laptops" vs the 2026 sweep's 4B default vs the owner's 1-2B ambition. Decide tiers clearly.
- "Use it to the best of our ability" vs "don't shove it down throats": useful AND restrained.
