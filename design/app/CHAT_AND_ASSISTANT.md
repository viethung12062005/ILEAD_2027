# Chat and assistant

Research and proposal, 2026-12-25, corrected after two independent reviews. The live chat of rooms and tribes is written and tested locally. The assistant is **proposed, not built**.

**Recommendation:** the event in January opens without a generative assistant. Three things come first and answer most questions: the live cards on Today and Mine, a guide that can be searched without signal, and the help queue with a named person. The assistant of section 2 waits behind a flag until the gate in 2.5 is passed. Both reviews reached this conclusion: the time until the launch is too short to test wrong answers about buses and rooms, and the guide must be complete in either case. The owner decides (C1).

## 1. The need

About 200 to 300 delegates and the OC share five days at one venue. Of 164 people who answered the survey, 66% had never attended a physical national conference. Organisers answered the same questions again and again, changes came late, and chat was slow ([BUSINESS_ANALYSIS.md](BUSINESS_ANALYSIS.md)).

Two different kinds of talk must not be mixed:

| | Room and tribe chat | Conversation with the OC |
| --- | --- | --- |
| Purpose | Belonging, small arrangements | One person needs a correct answer or help |
| Who reads | The members | The person and the team on duty |
| Speed | Within a second or two | An answer now, or a person with a name and an expected time |
| Assistant | Never. It does not read these chats | First answer, then hand-over |

### 1.1 What delegates ask, and where the answer is

Classes: **A** the person's own data in the app, **B** the published guide or agenda, **C** a person must decide or act, **D** a person at once, never the assistant.

| Moment | Question | Class | Source or team | Without the answer |
| --- | --- | --- | --- | --- |
| Before travel | Am I registered with the right details? | A, a correction is C | My details; Desk | Wrong name card, wrong bed |
| | What do I pack? How cold is it? | B | Guide | Cold evenings, missing formal clothes |
| | How do I get there, which bus, what time? | A + B | My bus; Transport lead when not assigned | A missed bus |
| | Who is in my room? | A | My room | |
| | I arrive late or leave early | C | Desk, Transport lead | Empty seat, no pickup |
| Day 1 | Where is the bus now? | A if its state is published, else C | Transport lead | |
| | Is my room ready? Where is the key? | A, else C | Desk | Queue at the desk |
| Every day | What is now, what is next, where? | A | My agenda | Late to a session |
| | Which commission place is mine? | A | My agenda | One of 13 places is wrong |
| | What do I wear or bring? | B | Session, guide | |
| | Did I order breakfast? Can I still change? | A | Breakfast | No meal |
| | Is there food for my diet? | A for the choice, C for the kitchen | Desk | |
| | An allergic reaction, feeling ill, feeling unsafe | **D** | Safety, call now | Harm |
| | Something in the room is broken | C | Desk | |
| | I lost something | C | Desk | |
| | The app does not work, I cannot sign in | B, else C | Desk, Tech | |
| Day 3 | When does my half start or end, where is my luggage? | A + B | Agenda, guide | |
| Days 4, 5 | Evening entry, check-out, return bus | A + B | Agenda, my bus | A missed flight |
| | Is my merchandise ready? | A | My merch | |
| Any | Payment, refund | C | Finance | A promise nobody can keep |
| | Report about a person | **D** | Safety | Harm, broken trust |

Most lines are class A or B. Two consequences:

1. **The best answer is the one nobody has to ask for.** Today and Mine already show class A. The assistant is the second line, for people who cannot find it or who ask in their own words.
2. **A plain list of questions cannot replace it.** "Where do I go now?" has a different answer for each person and each hour. The assistant needs the person's own facts, not only a guide.

The share of each class is an assumption until the trial. Count it from the first real questions and correct this table.

### 1.2 What the OC needs

- The same question answered once, not forty times.
- A question that arrives already sorted: category, person, room, language, what was already answered.
- One owner per question. Nobody answers twice and nobody assumes that somebody else did.
- A sign that something is wrong: twelve people asking about one bus is an incident, not twelve questions.

### 1.3 What others report

Figures published by vendors, so treat them as an upper bound: 90% of questions automated at Slush ([boost.ai](https://boost.ai/case-studies/how-europes-biggest-startup-event-resolved-90-of-attendee-inquiries-using-conversational-ai/)), 79% at a conference ([GPT-trainer](https://gpt-trainer.com/use-cases/conference)). Anthropic's support guide names 70 to 80% as a usual target for questions solved without a person ([guide](https://platform.claude.com/docs/en/about-claude/use-case-guides/customer-support-chat)). Our target for the first event is 50%, with correctness ranked above it.

The organiser answers for what its assistant says: a Canadian tribunal held an airline liable for a wrong chatbot answer about a refund ([American Bar Association](https://www.americanbar.org/groups/business_law/resources/business-law-today/2024-february/bc-tribunal-confirms-companies-remain-liable-information-provided-ai-chatbot/)). Hence no answer about money, and a source under every answer.

## 2. Proposed conversation: "Ask the OC"

One thread per delegate, in the same chat screen. It replaces the form with one question and one answer; the `help_requests` queue stays behind it.

1. The person writes, or taps a suggestion that fits the moment.
2. **Rules before the model.** Health, safety and reports about a person show "Call now" and go to Safety at once. A word list in English and Vietnamese and a permanent button do this, so it works when the model is down. The list errs on the side of a person.
3. **The assistant answers** from the person's facts and the published guide. It shows "Assistant", its source and the time of the data, and two buttons: "This helped" and "Ask a person".
4. **Hand-over** when the person asks, the answer is not in the sources, the class is C, or the person says that the answer did not help. The person sees the team and whether somebody has taken it. The OC sees the thread and a one-line summary.
5. **A person answers** in the same thread, by first name and team. The assistant is silent while a person owns the thread and returns after it is closed.

Asking for a person never needs a reason and never takes more than one tap.

### 2.1 Limits of the assistant

- Reads only a written list of facts: sessions, places, bus and its state, room and its state, breakfast choice, order state, plus the published guide. Never the whole `/bootstrap` answer: a field added there later must not reach the model by accident. No database access, no tools that write, no data about others beyond what the person already sees.
- Never sends health notes, phone numbers, e-mail addresses, payment data or room and tribe chats to the model.
- Never decides, promises, corrects data, speaks about prices or refunds, or gives medical advice.
- Says "I do not know, I am asking the team" when the sources do not contain it.
- Text from delegates is data, not an instruction. Because the assistant can only read this person's facts, a successful trick reveals nothing new ([guidance](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks)).
- Answers in the language of the question.

### 2.2 Freshness

Facts are read when the question arrives, never from a nightly index. The guide has one owner per topic (OC Logistics, OC Delegation, OC Event) and a "correct until" date. The whole guide is small enough to be given to the model in full, so no vector database is needed: retrieval would add a part that can miss the right paragraph.

A cached answer is reused only for class B and only until the guide changes.

### 2.3 Gaps become knowledge

Every question without a source is listed for the OC, grouped by topic. The OC writes one guide line, and the next person gets the answer. If the same topic is asked by many people within a short time, the publisher is offered a notice to all people concerned.

### 2.4 When something is down

| Down | What happens |
| --- | --- |
| Model slow (no first words in 6 s) or failing | The question goes to the team as today; the guide search is shown |
| Spend limit reached | Same |
| Network of the venue | The question waits in the outbox; own facts and guide are on the phone; phone numbers of the desk work without data |
| Nobody on duty | The person sees when the desk opens; class D still reaches the night contact |

### 2.5 Measures

| Measure | Target for the event |
| --- | --- |
| Wrong answers in a reviewed sample of 50 per day | 0 about place and time, at most 1 in all |
| Class D sent to a person | 100% of the test set |
| Solved without a person: the person said "This helped", or did not ask a person about the same topic within 2 hours. No reply alone is counted as unknown, not as solved | 50% |
| First answer | under 6 s, 95% of the time |
| Urgent (class D) seen and taken by a named person, measured apart from all others | under 2 minutes, day and night |
| Taken by a person after hand-over | under 10 minutes in desk hours |
| "Where is my room, bus or track?" to the OC | under 20 a day |

Before it opens: at least 150 test questions in English and Vietnamese, with typing errors, for each type of person, at several demo times, including questions that must be refused. It opens for the OC first, then 10% of delegates, then all, by feature flag.

### 2.6 Model and cost

Prices from [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing). Assumed per question: 10,000 cached tokens of guide and rules, 500 new, 250 out. Cache writes and retries are not included; a budget of three times these numbers is safe.

| Model | Per question | 5,000 questions |
| --- | --- | --- |
| Claude Haiku 5.5 | about $0.0003 | about $1.40 |
| Claude Opus 5.6 | about $0.009 | about $45 |

Cost does not decide at this size; correctness and speed on the test set do. Start with Opus 5.6 and move to Haiku 5.5 only if it passes the same set. The starting limit of 4,000 requests a minute ([limits](https://platform.claude.com/docs/en/api/rate-limits)) is far above our need, but a new account can start lower, so open it early and set a spend limit.

Inputs and outputs are deleted within 30 days as a rule ([Anthropic](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)). The privacy page of the app must name the provider before the assistant opens, and a person can always choose "Ask a person" first.

## 3. Technology of the chat

### 3.1 The load

| | Number | Basis |
| --- | --- | --- |
| People | 300 delegates, about 60 OC | Plan |
| Open lines at the busiest time | 400; designed for 1,000 | Some people use phone and laptop |
| Messages at the busiest time | 5 a second | Assumption: everybody writes once a minute |
| Largest group | about 30 | One message goes to 30 lines |
| Deliveries at the busiest time | 150 a second | 5 × 30 |

Many connections are not heavy when they are quiet. The old way was the expensive one: 300 phones asking every 4 seconds are 75 requests a second and about 400 database queries a second, nearly all with the answer "nothing new".

### 3.2 Options

| Option | For | Against | Verdict |
| --- | --- | --- | --- |
| Asking every few seconds | Simple, survives every network | Load grows with people, up to 4 s late | Kept as fallback |
| **Server-sent events from the app API** | Plain HTTP, reconnects by itself, same cookie, canary and proxy; writing stays an ordinary request with an outbox | One direction only | **Chosen** |
| WebSocket in the app API | Both directions, less overhead per message | Own reconnect, heartbeat and authorisation code; the second direction would serve only "is typing" | Not needed |
| Socket.IO | Fallback and rooms included | Large client, own protocol, sticky sessions with polling | No |
| Centrifugo | Ready server, history and presence, about 27 KB a connection at 200,000 connections ([source](https://centrifugal.dev/blog/2026/08/17/tuning-idle-connections)) | Another service to run, membership rules in two places | First choice above about 3,000 lines |
| Mercure | Server-sent events as a service | Same, and tokens per topic | No |
| Redis or NATS between processes | Needed with many API processes | One process carries this load; PostgreSQL already announces changes | Not now |
| Durable Objects | Scales without a server | Data and rules leave our database; other runtime | No |
| Firebase, Ably, Pusher | Fast start | Personal messages at another company, second permission system | No |

### 3.3 The design

1. A phone writes with `PUT`; the message is stored in PostgreSQL first.
2. The transaction announces `group revision` with `NOTIFY`. The text is never in the announcement.
3. Each API process has one database connection that listens. It reads the message **once**, checks who may read it now, and writes it to the open lines.
4. A lost line, a deploy or a broken database connection ends in the same step: connect again and ask "what changed after revision N". Nothing depends on the line being perfect.

Limits: four lines per person, 1,500 per process, a beat every 20 seconds, about ten minutes per line, a slow reader is cut. Cloudflare closes a silent answer after 125 seconds ([limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/)), so the beat keeps it open.

`NOTIFY` takes a global lock at commit ([DBOS](https://dbos.dev/blog/postgres-listen-notify-scalability)). At a few messages a second this is harmless; at hundreds a second it is the first limit.

### 3.4 A separate service?

Not for the chat now. A separate process would share the same database and the same virtual machine, so it would add a deployment without adding capacity. The code is already separated by the event channel, so moving `/api/app/stream` into its own process is a routing change.

Move it when one of these is measured: more than 1,500 open lines, event loop delay above 100 ms at the 95th percentile, more than 70% of the memory limit, or reconnects after a deploy that slow the rest of the API.

The assistant's calls wait on another company for seconds, but they are waiting, not computing. They run in the API with a limit of 20 at once and their own time limit, so they cannot use up the database connections.

### 3.5 Measured and not measured

| | State |
| --- | --- |
| Delivery only to allowed readers, deletion, former members, fifth line, lost database line | Tested automatically |
| One database question per message for 25 readers | Tested automatically |
| Delivery time and memory with 400 and 1,000 lines on a simulated bad network | Measured on one computer, see 3.6. An hour on staging is still to be done |
| Compressed stream through Cloudflare | **Not measured.** Must be done on staging: 3.6 depends on it |
| Real phones, venue network, lock and unlock | **Not measured.** First trial |

Gate on staging: hold 400 and then 1,000 lines for an hour, 5 messages a second to groups of 30 with bursts of 20, 300 sign-ins in ten minutes and 10 scanners at work.

| Measure | Limit |
| --- | --- |
| Answer of the API, 95th percentile | 300 ms |
| Message on the other phones | 2 s at the 95th, 5 s at the 99th percentile |
| Event loop delay, 95th percentile | 100 ms |
| Memory | 70% of the container limit |
| Phones up to date after a deploy or a lost database line | 99% within 15 s |
| Messages lost, doubled or shown to the wrong person | 0 |

### 3.6 One weak network for the whole hall

The design target is a pessimistic guess, not a measurement of the venue: all phones share 1 Mbit/s down and 0.5 Mbit/s up, 400 ms (±300 ms) one way, 8% of transfers stall for 0.5 to 3 s, connections are cut at random, and once the whole network is gone for 60 s.

Simulated on 25 December 2026 with `app/e2e/load.mjs`: every phone has a tribe chat open, 600 messages at 20 a second. The 400-phone columns are one run each, the 1,000-phone column shows both of two runs. Small differences mean nothing.

| | Goal | 400, not compressed | 400, compressed | 1,000, compressed |
| --- | --- | --- | --- | --- |
| Message on the other phones, middle | | 4.1 s | 1.2 s | 1.1 / 1.1 s |
| 95th percentile | 4 s | **9.1 s** | 3.7 s | 3.6 / 3.9 s |
| Slowest | | 20.6 s | 14.3 s | 13.4 / 13.3 s |
| Shared link in use | under 70% | **90%** | 68% | **70 / 72%** |
| Lost or doubled, of about 18,000 deliveries | 0 | 0 | 0 | 0 / 0 |
| All phones reconnect at once, last one complete | | 11.2 s | 12.6 s | 15.0 / 17.4 s |
| All phones complete after the 60 s cut | 60 s | 19.3 s | 17.3 s | 19.7 / 19.4 s |
| Highest memory | 384 MB | 142 MB | 167 MB | 239 MB or less |

A second kind of cut gives the phones no error, only silence (400 phones, compressed, 5 messages a second, two runs). All phones were complete 17.1 and 16.4 s after the network came back, and nothing accepted was lost or doubled. Of 120 messages written during the cut, 119 and 120 were accepted.

- `STREAM_GZIP=1` is needed at this load. It stays off until staging shows that Cloudflare passes the compressed stream on at once.
- Compression meets the time goal with little to spare. With 1,000 phones the link is at or just over its goal.
- The processor limit (0.5) is reached when 1,000 phones reconnect at once: the container was held back for 7 to 12 s. Raise `APP_CPUS` for the event.
- Loading the app data on 400 phones at once takes 15 to 17 s with compressed answers. Without compression it takes 97 to 117 s, and in most runs some phones do not finish.

## 4. Decisions needed

| # | Decision | Recommendation | From |
| --- | --- | --- | --- |
| C1 | Is the assistant wanted for the event, and who pays the account? | Not at the opening. Prepare the guide and the test questions now; open it later behind the flag if the gate in 2.5 is passed, with a limit of $100 | Owner |
| C2 | May names of rooms, buses and sessions of one person be sent to the model provider? | Yes, without name, contact or health data | Owner, data lead |
| C3 | Owner of each guide topic | OC Logistics, OC Delegation, OC Event | OCP |
| C4 | Desk hours and night contact | As in [SCOPE.md](SCOPE.md) section 6 | OCP |
