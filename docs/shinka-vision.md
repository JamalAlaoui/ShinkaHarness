# The Shinka vision

*(Owner vision, formulated 2026-11-28. Shinka is an independent project that started from LearnHarness. This document states what Shinka adds on top of [the theory of learning and teaching](teaching-methodology.md), which remains the canonical theory layer. It records decisions; it is not an implementation spec. Every implementation follows an approved plan.)*

## 1. Why Shinka exists

LearnHarness measures what the learner holds, plans the minimal tree to the goal, and teaches it one reasoning step at a time. Shinka keeps all of that. It adds a conviction: **being taught is not enough for knowledge to stick.**

Two gaps motivate Shinka:

- **Held is not usable.** A proposition that lands as obviously true during a lesson comes to mind in roughly one kind of situation: the lesson's. The practice doctrine already names this gap. Shinka closes it inside the learning course itself, by applying the goal in the real world.
- **The illusion of competence.** A learner can leave a session feeling smarter without having learned anything durable. Teach-phase checks ask about a step that was explained moments ago. That step is still active in the learner's mind, so a correct answer shows comprehension, not retention. Shinka wants evidence that survives leaving the lesson.

## 2. The pillars

1. **Hands-on application.** The learning course ends in real work done outside the app (§4).
2. **Barbara Oakley's *Learning How to Learn*.** Shinka draws on its main points:
   - **Focused vs. diffuse thinking.** *Dropped* — Shinka does not offer breaks (§5).
   - **Chunking.** Compressed units of understanding protect working memory and carry knowledge across sessions (§6).
   - **Guarding against the illusion of competence.** The system makes sure progress is real, not just felt (§7).

## 3. Design principle

> **Shinka's mechanisms never stand between the learner and the material: retrieval and reflection live inside existing moments (probe, checks, seams) rather than as added gates.**

Every mechanism below follows this principle. Each one is justified on its own merits, but together they could make it heavy just to get started learning. When a new idea would add a step before the learner can reach the material, it should instead be folded into a moment that already exists.

## 4. The Apply phase

A teaching session gains a fourth phase:

**Probe → Plan → Teach → Apply**

In Apply, the learner completes a **real project outside the app** that ties the whole goal together, reports back, and defends the work. When Apply is enabled for a session, the learning course is complete only once the project has been reported and assessed.

### 4a. Why a real-world project

- **It forces retrieval from the inactive state.** Out in the world there is no lesson on the screen. What the goal needs must come to mind on its own.
- **It adds context.** This is the third step of Oakley's chunk formation: knowing *when and how* to use an idea comes from using it.
- **It builds in time away.** Diffuse thinking, and often sleep, get a chance between teaching and assessment.
- **It is hard to fake.** A defense of one's own work is direct evidence against the illusion of competence.

### 4b. Decisions

| Topic | Decision |
| --- | --- |
| Kind of hands-on | Real tasks in the world: build something, code in one's own environment, run an experiment. The learner reports back and the agent assesses. Not in-app executable exercises. |
| Timing | One final project at the end of the learning course. No per-node tasks, no homework between sessions. |
| Placement | A fourth phase inside the teaching session, in the same conversation. The learner returns to that session with the report. |
| Transition | The teacher proposes the transition when it judges the goal taught and checked. Apply starts only when the learner approves. The learner can decline ("not yet") and receive more teaching. |
| Agent | A new, fourth agent: **`mentor`**, with its own doctrine and tools. It takes over after approval, as the teacher takes over from the prober. |
| Naming | Agent `mentor`; the phase is shown as **Apply** in the UI. |
| Project design | The mentor first asks whether the learner has a project of their own in mind. If so, the mentor shapes it until it genuinely requires the whole goal. If not, the mentor proposes one. Either way, the learner can adjust it before it is locked. |
| Criteria | Both kinds. **Visible deliverables**: what the learner must build or hand in. **Hidden understanding checks**: locked at project-lock time and probed during the defense. |
| Project brief UI | An artifact card in the transcript, like the probe-completion card. No extra chrome. |
| Report | The learner's account of the work. The mentor can read referenced local files, such as code or photos, through the existing read-only file tools. |
| Assessment | An **oral defense**. The mentor reads the report and files, then asks follow-up questions about the learner's *own* work, drawing on the hidden checks. The verdict comes only after the defense. |
| Gaps found in the defense | The mentor repairs them surgically itself, the way the practitioner repairs in its pause, and continues the defense. There is no phase change back to Teach. |
| After passing | A verdict card in the transcript, and the session ends. No follow-up scheduling and no graph extraction of the defense. |
| Optional | Apply is chosen **per session at creation**, with a toggle next to the model picker. A global setting supplies the toggle's default, which is **on**. |

## 5. Focused vs. diffuse thinking

**Focused mode** is concentrated work along familiar paths. **Diffuse mode** is relaxed, background processing, where new connections and insight often arrive: on a walk, in the shower, in sleep. Learning works best when the learner alternates between them. Being stuck on a wrong approach (the *Einstellung* effect) is usually better broken by stepping away than by pushing harder.

**Dropped (2026-11-29).** Breaks were designed as teacher-offered pauses (at natural seams and when the learner is stuck) with a break screen and a loose thought to carry. While settling the details, the owner dropped the pillar as too intrusive on the learner's work: Shinka does not offer breaks. The learner steps away on their own terms; the Apply phase still builds in time away between teaching and assessment (§4).

## 6. Chunking

### 6a. The problem chunks solve

Working memory holds only about four items. A novice spends one slot on every loose part and drowns. An expert sees the same material as a few **chunks**: units compressed by meaning so tightly that each takes a single slot. That frees slots for new thinking. A chunk is not a summary. It is something the learner can **think *with*** as one unit.

LearnHarness's graph stores objective propositions and reasoning chains. It records nothing about what the learner has compressed into a usable unit. The teaching theory's "click" (teaching-methodology §3) is chunk formation, but nothing captures it. Shinka adds a **cross-session chunk library**:
- New lessons can build on earlier chunks as units.
- The learner can see the larger things they have mastered.

### 6b. Decisions

| Topic | Decision |
| --- | --- |
| What a chunk is | One short compressed statement over a subgraph, linking **down** to the propositions and chains it packs. A new, higher level above propositions. Chunks can contain other chunks. |
| What it represents | **The learner's own achieved compression**, not objective content structure. This deliberately breaks LearnHarness's rule that the graph stores no learner state. |
| When it forms | At a **milestone**: one of the few plan nodes (typically 2–4 per session) where an idea closes, marked by the teacher in the plan. Every end node is a milestone, so the last node always is. The chunk packs the milestone and the nodes leading to it since the previous milestone. The learner writes it **in one sentence, in their own words**, and the teacher checks it. *Adjusted after the first real run (2026-11-28): one chunk per node was too many — steps on the way to an idea are not chunks.* |
| Judging the sentence | **Errors, not completeness.** A sentence holds when nothing in it is wrong and it is about the idea, even if it leaves out a condition or the why, runs long or spills into two sentences. The teacher may add one short line on what could sharpen it, but saves it. Only a wrong sentence (a false claim, a reversed relation, off the idea) is sent back: the teacher points at what is wrong without writing the correct version, repairs if needed, and the learner rewrites. Always saved in the learner's own words. *Adjusted after the first real run (2026-11-28): rejecting correct-but-incomplete sentences was too strict.* |
| Nesting | Grows **organically across sessions**. When a new plan node builds on several earlier chunks, the new chunk contains them. There is no separate session-goal chunk and no post-Apply chunk. |
| "Builds on" links | **Declared by the teacher in the plan.** The teacher reads the chunk library while planning and states, for each plan node, which earlier chunks it builds on. The links are visible in the plan diagram. |
| Handles in lessons | When teaching builds on an earlier chunk, it appears as a "builds on: X" handle. Opening it is an **instant lookup**: the learner's sentence is shown immediately and can be unfolded to its propositions and chains. There is no retrieval gate, because a handle is usually opened in a moment of doubt. |
| Retrieval of old chunks | Happens in the **existing probe**. The prober sees the chunk library and briefly checks the chunks relevant to the goal. No extra steps (§3). |
| Library view | A dedicated **Chunks** view in the sidebar: the learner's sentences as a tree, foldable to sub-chunks and propositions, with links to the source sessions. The graph view itself is unchanged. |
| Editing | The learner can **edit a chunk's sentence freely** in the Chunks view, without an agent check. |
| Practice | Chunks enter practice **both ways**: selectable in the practice-session picker, and readable by the practice agent from the library. Practice treats them as units, especially in composition mode, which trains a chain run as one held whole. |
| Setting | **Always on.** No setting. |

## 7. The illusion of competence

Oakley's classic illusions are rereading, recognizing a solution, and feeling familiar with material without being able to produce it. Shinka guards against them **through the mechanisms above**. It adds no separate gates (§3):

- **Apply's oral defense.** The learner defends their own real-world work after time away from the lesson (§4).
- **Chunk compression.** Each milestone requires the learner to *produce* the compression in their own words, not recognize it (§6).
- **Probe retrieval of old chunks.** Each new session retrieves earlier chunks relevant to the goal before planning builds on them (§6).
- **Hypercorrection** (added 2026-11-29). A check missed with high confidence is treated as a belief, not a slip: the teacher has the learner say why it seemed right, names the wrong idea, shows where it breaks and teaches against it, then returns with a fresh check from another angle before the milestone's chunk. Confident wrong predictions are resolved the same way. Doctrine only (`teacher/20-teaching.md`, `teacher/28-predictions.md`); confident errors are high-yield to confront (Butterfield & Metcalfe 2001).
- **Producing over recognizing** (added 2026-11-29). Quizzing gains a **Mixed** mechanic, now the default: prober and teacher carry both multiple choice and free recall and choose per question — free recall when the learner must produce the idea, a reason or an example; multiple choice for telling confusable models apart, quick reads and predictions (its confidence slider feeds hypercorrection). Explicit Multiple choice / Free recall choices are kept.
- **His own example** (added 2026-11-29). Where a step is abstract, the teacher may ask for an example from the learner's own life or work instead of a regular check — free recall only, at most one per stretch to a milestone.

- **Teaching a novice** (added 2026-12-07). Practice gains a fourth mode, **explain**: the learner explains a chunk or core idea to a novice — a separate model on the cheap slot (the `novice` role) that sees only its profile and the learner's own words, never the material or the committed solution. The practice agent sets the novice's profile per problem (what it already knows — the difficulty knob), relays each explanation verbatim with the `novice` tool, and stays silent unless the learner asks for a hint. The novice asks one question at a time until it understands, then summarizes in its own words; the practice agent concludes on that summary with a verdict against its committed key points. Rationed: only on a target already recalled in the session, at most once or twice per session, unless the learner asks. Gaps in an explanation surface as the novice's confusion (the Feynman technique); a novice still believes a wrong explanation that hangs together, so correctness is judged at the verdict.

**No further guards for now** (decided 2026-11-28; hypercorrection above was added later). Two candidates were considered and deferred:
- Calibration feedback that compares stated confidence with actual results (a learner-facing view; confident errors are also not remembered across sessions).
- Teach-phase checks aimed at earlier steps rather than the one just read.

They remain options for later.

## 8. Independence from upstream

Shinka is a standalone project. Staying merge-compatible with upstream LearnHarness is **not** a design constraint. Core changes to phases, agents, tools, session creation, the graph and settings are expected. Concrete separation steps (naming and branding, repository remotes, package and app identifiers, license attribution) are separate decisions.

## 9. Open details for the implementation plan

These follow from the decisions above and must be settled when the implementation plan is written:

- **The Teach → Apply seam.** *Settled:* with breaks dropped (§5), the seam is the last milestone's chunk, then the Apply proposal.
- **The final plan node.** Its chunk compression, a possible break offer and the Apply proposal all meet at the end of teaching. *Settled with the chunk implementation:* the last node is always a milestone (every end node is), and Apply is proposed only once its chunk is saved (`propose_apply` is refused while a chunk is open). Breaks were dropped (§5).
- **The probe check of old chunks.** How the prober checks relevant chunks briefly, without lengthening the probe, needs doctrine wording. *Settled with the chunk implementation:* at most one question per goal-relevant chunk, folded into the probe's other questions where possible (`prober/10-probe-doctrine.md`).
