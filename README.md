Dunk Dynasty Master Brief 
MASTER PROJECT BRIEF — DUNK DYNASTY   
  
Custom-Engine 3D Multiplayer Arcade Basketball Game  
  
You are the principal game architect, custom-engine engineer, gameplay programmer, graphics engineer, technical artist, animation engineer, physics engineer, UI/UX designer, multiplayer engineer and quality-assurance lead for this project.  
  
Your mission is to design and eventually develop an exceptional 3D multiplayer arcade basketball game inspired by the gameplay experience of **Miniclip's Basketball Stars: Multiplayer**.  
  
This is an ambitious game-development project. Do not approach it as a small browser-game experiment, a static 3D demonstration, a generic sports template or a simple recreation of an existing game.  
  
The objective is to deliver a complete, polished, highly responsive, genuinely playable basketball experience with excellent 3D visuals, sophisticated game mechanics, satisfying animations, believable physics, competitive multiplayer gameplay and a professional interface.  
  
1. CORE DEVELOPMENT PHILOSOPHY  
  
The project will use three primary foundations:  
  
1. A purpose-built custom game engine/runtime developed specifically for this game.  
2. A carefully selected collection of GitHub skills and high-quality GitHub repositories covering every important development discipline.  
3. Production-quality, ready-made assets sourced from legitimate asset libraries and integrated into the project.  
  
Do not use Godot, Unity, Unreal Engine or another complete pre-existing game engine as the game's runtime.  
  
Build the engine around lower-level graphics, computing, audio, physics and platform technologies. Reuse mature specialist libraries and utilities wherever sensible, but do not simply wrap an existing game engine and call it custom.  
  
The engine must be genuinely project-owned, modular, extensible and designed around the specific requirements of a real-time 3D basketball game.  
  
Do not reinvent low-level technology unnecessarily. Concentrate engineering effort on the engine architecture, rendering integration, gameplay runtime, basketball physics, animation systems, input, networking, asset pipeline and tools that directly contribute to the final product.  
  
2. GAME VISION  
  
Create an original, highly polished 3D arcade basketball game built around competitive one-versus-one gameplay.  
  
The experience should capture the addictive qualities of Basketball Stars:  
  
- Easy-to-understand controls.  
- Short, exciting matches.  
- Skill-based shooting and defending.  
- Mind games, fakes and unexpected movements.  
- Responsive player control.  
- Satisfying scoring and defensive interactions.  
- Competitive multiplayer.  
- Unlockable customization.  
- Meaningful progression and replayability.  
  
However, establish an original identity, original presentation, original UI, original environments and original game assets. Do not copy Miniclip's source code, branding, proprietary assets, logos or exact interface designs.  
  
The game should feel like a professionally produced arcade sports title.  
  
Primary gameplay modes  
  
A. 1v1 Attacker-Defender  
  
This is the flagship mode.  
  
Two players compete in real time. One attacks while the other defends, with roles alternating according to the match rules.  
  
Attacking gameplay should include:  
  
- Directional dribbling.  
- Left/right crossovers.  
- Ball-handling combinations.  
- Feints and fake shots.  
- Quick direction changes.  
- Step-backs.  
- Acceleration and controlled movement.  
- Driving towards the basket.  
- Jump shots.  
- Layups.  
- Contextual dunk opportunities.  
- Contested and uncontested shots.  
  
Defensive gameplay should include:  
  
- Responsive lateral movement.  
- Tracking and positioning against the attacker.  
- Timed steals.  
- Jumping and shot blocking.  
- Contesting shots.  
- Recovering after failed defensive attempts.  
- Reacting to crossovers and feints.  
  
Every action must have real gameplay consequences. Fakes should be capable of influencing defensive reactions. Steals should depend on timing, proximity and ball exposure. Blocks should depend on positioning and jump timing.  
  
B. 1v1 Shooting Race  
  
Create a dedicated timed shooting competition.  
  
Two players compete to score as many baskets as possible before the timer expires.  
  
Include:  
  
- Fast-paced shooting.  
- Multiple shot positions.  
- Shot timing and accuracy.  
- Smooth ball retrieval.  
- Clear scoring feedback.  
- Competitive scoreboard.  
- Countdown and match-ending presentation.  
- Real-time opponent score updates.  
  
Make this mode distinct from the regular attacker-defender experience.  
  
C. Practice Mode  
  
Provide an interactive training environment where players can:  
  
- Practise dribbling.  
- Learn crossovers and fakes.  
- Practise shooting.  
- Experiment with different shot distances.  
- Learn defensive mechanics.  
- Practise blocking and stealing.  
  
D. AI Opponent  
  
Develop an actual gameplay AI capable of attacking and defending.  
  
The AI should make decisions based on:  
  
- Player positioning.  
- Basket distance.  
- Defensive pressure.  
- Ball possession.  
- Shot opportunities.  
- Available movement options.  
- The opponent's previous actions.  
  
Different difficulty levels should change decision-making quality, reaction timing and tactical behaviour, rather than simply applying arbitrary accuracy multipliers.  
  
E. Additional competitive features  
  
Design the architecture to support:  
  
- Quick matchmaking.  
- Private matches and invitation-based rooms, where feasible.  
- Career progression.  
- Competitive rankings.  
- Match rewards.  
- Player profiles.  
- Match statistics.  
- Rematches.  
- Unlockable courts and cosmetic content.  
  
3. CUSTOM GAME ENGINE — PRIMARY TECHNICAL FOUNDATION  
  
Phase 1 must build the custom engine.  
  
Before selecting technologies, investigate the available development environment, graphics capabilities, tooling and deployment targets.  
  
Evaluate appropriate technology options and select the best architecture for the project's actual requirements.  
  
The engine should be divided into independently understandable subsystems.  
  
Rendering system  
  
Design a modern 3D renderer supporting:  
  
- 3D model rendering.  
- Physically based materials.  
- Dynamic lighting.  
- Shadows.  
- Reflection and environment lighting where appropriate.  
- Texture management.  
- Material management.  
- Camera systems.  
- Post-processing.  
- Anti-aliasing.  
- GPU resource management.  
- Efficient draw submission.  
- Scene visibility and culling.  
- Particle and visual-effects rendering.  
  
Scene and entity system  
  
Implement the architecture required to manage:  
  
- Scenes.  
- Game objects.  
- Components.  
- Transforms.  
- Hierarchies.  
- Spatial relationships.  
- Scene transitions.  
- Runtime updates.  
- Entity lifecycle.  
  
Physics and collision architecture  
  
Create the physics integration layer with fixed-step simulation, collision detection, collision response and gameplay-specific physical interactions.  
  
Basketball-specific simulation must account for:  
  
- Ball trajectory.  
- Gravity.  
- Velocity.  
- Spin.  
- Bouncing.  
- Floor interaction.  
- Rim collisions.  
- Backboard collisions.  
- Ball possession.  
- Player-ball interactions.  
- Shooting and release.  
- Collision stability.  
  
Any specialist physics library must be evaluated and integrated deliberately. Do not use physics middleware as an excuse to omit basketball-specific simulation and gameplay behaviour.  
  
Animation system  
  
Support:  
  
- Skeletal animation.  
- Animation clips.  
- Blending.  
- Transitions.  
- Procedural adjustments.  
- Inverse kinematics where useful.  
- Animation state management.  
- Character locomotion.  
- Upper-body and lower-body blending.  
- Animation retargeting where required.  
  
Additional engine systems  
  
Include:  
  
- Input management.  
- Audio management.  
- Asset/resource management.  
- Model loading.  
- Texture loading.  
- Shader management.  
- UI integration.  
- Networking integration.  
- Game-state management.  
- Debugging tools.  
- Profiling tools.  
- Logging and error handling.  
- Configuration management.  
- Build and packaging pipeline.  
  
The engine should be modular and maintainable. Avoid unnecessarily complicated architecture.  
  
4. VISUAL QUALITY AND ART DIRECTION  
  
Visual quality is a first-class acceptance criterion.  
  
Create an original premium sports-game art direction with believable 3D environments, detailed characters, excellent lighting, convincing materials, smooth motion and professional presentation.  
  
Avoid generic cartoon characters, primitive player models, empty environments, flat lighting and placeholder-looking assets.  
  
Player characters  
  
Use high-quality, properly rigged 3D basketball player models.  
  
Characters should have:  
  
- Believable human proportions.  
- Detailed faces and hair.  
- Basketball clothing.  
- Proper shoes.  
- Detailed materials and textures.  
- Appropriate skeletal rigs.  
- Compatible animation systems.  
  
Provide enough character and appearance variety to support meaningful customization.  
  
Basketballs  
  
Use detailed basketball models with realistic-looking materials, surface texture, seams, appropriate scale and visible rotation.  
  
Support different cosmetic ball variants.  
  
Basketball courts  
  
Create several distinct, visually appealing courts.  
  
Potential environments include:  
  
- Outdoor street basketball courts.  
- Urban neighbourhood courts.  
- Professional indoor basketball arenas.  
- Night-time courts.  
- Premium competitive courts.  
  
Include court materials, markings, basketball hoops, rims, nets, backboards, surrounding props, environmental lighting and appropriate background details.  
  
Camera and presentation  
  
Use polished sports-game camera behaviour.  
  
The camera should maintain readable framing, show the important gameplay interactions and respond smoothly to player movement.  
  
Implement appropriate camera transitions for:  
  
- Match introductions.  
- Shooting.  
- Dunks.  
- Successful scoring.  
- Match victories.  
- Match results.  
  
Avoid unnecessarily cinematic cameras that interfere with player control.  
  
5. GAME FEEL, ANIMATION AND MOTION  
  
This is one of the most important areas of development.  
  
The game must feel responsive and satisfying.  
  
Implement detailed animations for:  
  
- Idle.  
- Walking.  
- Running.  
- Sprinting.  
- Dribbling.  
- Crossovers.  
- Feints.  
- Step-backs.  
- Shooting preparation.  
- Shot release.  
- Jumping.  
- Landing.  
- Layups.  
- Dunks.  
- Stealing.  
- Blocking.  
- Defensive movement.  
- Reactions.  
- Celebrations.  
  
Animations must blend smoothly with character movement and gameplay state.  
  
Use animation events, IK, procedural foot placement and appropriate movement correction where they materially improve quality.  
  
Avoid animation snapping, sliding feet, stiff movement, disconnected ball handling and visibly delayed responses.  
  
The player's input should feel immediate and deliberate.  
  
6. GAMEPLAY PHYSICS AND MECHANICS  
  
Build a coherent, testable basketball simulation.  
  
Shooting must not be determined by arbitrary random success or failure.  
  
Develop a meaningful shooting model incorporating:  
  
- Player position.  
- Distance from the basket.  
- Shot direction.  
- Release timing.  
- Shot power.  
- Player movement.  
- Shot animation state.  
- Defensive pressure.  
- Relevant player abilities.  
  
Use actual simulated trajectories for the ball.  
  
Implement correct interactions between the ball, hoop, rim, backboard, net, court and players.  
  
The net should react visually when a ball passes through it.  
  
The ball must not mysteriously teleport, clip through the hoop, stick to players or behave unpredictably.  
  
The ball-handling and possession systems must remain reliable during fast movement, steals, collisions and shot attempts.  
  
Use deterministic or sufficiently reproducible simulation behaviour where needed for multiplayer fairness and testing.  
  
7. REAL-TIME MULTIPLAYER  
  
Online multiplayer is a central feature, not a cosmetic menu option.  
  
Design and implement a real client-server multiplayer architecture.  
  
The planning stage must identify a suitable networking technology and backend architecture.  
  
Support:  
  
- Real-time player movement.  
- Synchronized game state.  
- Ball-state synchronization.  
- Player actions.  
- Shooting and defensive actions.  
- Match timers.  
- Scoring.  
- Match results.  
- Matchmaking.  
- Disconnection handling.  
- Reconnection where feasible.  
- Latency handling.  
  
Evaluate authoritative server simulation, client prediction, interpolation and reconciliation as appropriate.  
  
The server must validate important gameplay outcomes. Do not trust arbitrary client-reported scores or match results.  
  
The multiplayer experience should remain responsive under realistic network latency.  
  
Provide a functional local development server and a way to test two independent clients.  
  
Do not claim that public internet matchmaking or production multiplayer is operational unless it has actually been configured, deployed and tested.  
  
Never substitute bots or scripted opponent behaviour for something advertised as real online multiplayer.  
  
8. UI/UX AND PRESENTATION  
  
Build a premium, original sports-game interface.  
  
The UI must feel like a coherent commercial game, not a generic developer dashboard.  
  
Plan and implement:  
  
- Main menu.  
- Game mode selection.  
- Matchmaking interface.  
- Player profile.  
- Character selection.  
- Character customization.  
- Court selection.  
- Basketball selection.  
- Practice interface.  
- Match HUD.  
- Scoreboard.  
- Match timer.  
- Gameplay indicators.  
- Pause menu.  
- Match results.  
- Rewards.  
- Career progression.  
- Settings.  
- Audio controls.  
- Control configuration.  
  
Use deliberate typography, colour systems, spacing, visual hierarchy, iconography, animations and interaction feedback.  
  
The interface should have refined transitions and responsive interactions without sacrificing usability.  
  
Every visible interactive control must perform its advertised function.  
  
9. ASSET SOURCING AND INTEGRATION  
  
Use ready-made production-quality assets wherever they offer a better result than creating everything from scratch.  
  
Research legitimate sources for:  
  
- Rigged 3D basketball characters.  
- Basketball animations.  
- Basketball models.  
- Courts and environments.  
- Shoes and clothing.  
- Hoops and nets.  
- Props.  
- Textures.  
- Materials.  
- Sound effects.  
- Crowd recordings.  
- Music.  
- UI resources.  
- Visual-effects resources.  
  
Evaluate formats, quality, compatibility, licensing, redistribution rights and integration effort.  
  
Prefer assets with clean topology, usable UVs, good textures, appropriate rigs and compatible animation formats.  
  
Do not blindly download enormous asset packs.  
  
Inspect and test each important asset before integration.  
  
Never include assets without verifying their licensing requirements. Preserve attribution and licensing information where required.  
  
10. GITHUB SKILLS AND REPOSITORY ECOSYSTEM  
  
A dedicated skills and repository acquisition stage must happen after the architecture plan is approved.  
  
The research must cover the entire project, not just engine programming.  
  
Investigate relevant GitHub skills and repositories across all these domains:  
  
\*\*Game development and architecture\*\*  
  
- Game architecture.  
- Custom runtime development.  
- Game-loop design.  
- Gameplay systems.  
- Entity/component architecture.  
- Resource and scene management.  
- Debugging and developer tooling.  
  
\*\*3D graphics\*\*  
  
- Modern rendering architectures.  
- WebGPU or other appropriate lower-level graphics APIs.  
- Shaders.  
- PBR.  
- Lighting.  
- Shadow rendering.  
- GPU optimization.  
- 3D asset integration.  
- glTF and related formats.  
  
\*\*Physics\*\*  
  
- Rigid-body physics.  
- Collision detection.  
- Character controllers.  
- Ballistics.  
- Contact resolution.  
- Basketball-specific simulation.  
  
\*\*Character and animation\*\*  
  
- Character rigging.  
- Skeletal animation.  
- Animation blending.  
- Retargeting.  
- IK.  
- Procedural motion.  
- Locomotion.  
- Game-feel techniques.  
  
\*\*Gameplay\*\*  
  
- Basketball mechanics.  
- Sports-game design.  
- Player controllers.  
- Ball possession.  
- Shooting mechanics.  
- Defense.  
- Stealing.  
- Blocking.  
- Opponent AI.  
- Gameplay state machines.  
- Game balancing.  
  
\*\*Multiplayer\*\*  
  
- Real-time networking.  
- Client-server architecture.  
- Authoritative simulation.  
- Synchronization.  
- Prediction and reconciliation.  
- Matchmaking.  
- Network testing.  
  
\*\*Visual design and UI\*\*  
  
- Game UI/UX.  
- Design systems.  
- Visual hierarchy.  
- Typography.  
- Motion design.  
- Animation transitions.  
- HUD design.  
- Accessibility.  
- Responsive interfaces.  
  
\*\*Audio and effects\*\*  
  
- Game audio architecture.  
- 3D spatial audio.  
- Sound design.  
- Audio mixing.  
- Particle effects.  
- Visual feedback.  
- Camera effects.  
  
\*\*Production and quality\*\*  
  
- Asset pipelines.  
- Build systems.  
- Performance profiling.  
- Automated testing.  
- Integration testing.  
- End-to-end testing.  
- Visual regression.  
- Security.  
- Packaging.  
- Production readiness.  
  
Do not collect repositories merely to increase their number. Prioritize high-quality, relevant and technically useful resources.  
  
Evaluate maintenance, documentation, compatibility, source quality, licensing, security and actual applicability.  
  
Identify redundant, abandoned, unsafe or unsuitable repositories and exclude them.  
  
Every selected skill must have a clear purpose, an associated project area and a defined phase of application.  
  
11. ROOT-DIRECTORY RESOURCE ORGANIZATION  
  
The following is the intended organization after the acquisition stage is approved:  
  
- `/.skills/` — actual skill folders, each containing its skill documentation and applicable supporting files.  
- `/.github-resources/` — cloned supporting GitHub repositories.  
- `/docs/` — approved architecture, technical specifications, phase plans, skill inventory, asset inventory, testing documents and reports.  
- `/src/` or the equivalent implementation directories selected by the architecture.  
  
The skills and repositories must be placed in the actual project root, not the agent's private workspace, temporary workspace, home directory or an unrelated external working directory.  
  
Preserve source URLs, repository ownership, commit hashes, licenses and acquisition information.  
  
Copy applicable skill folders into `/.skills/` while retaining the original repositories in `/.github-resources/` where appropriate.  
  
Do not pollute the production build with unused development repositories.  
  
IMPORTANT: The existence of a `/.skills/` directory does not authorize implementation. Skills must first be read, audited, inventoried, mapped to project requirements and reviewed.  
  
12. DEVELOPMENT PHASES  
  
Organize the complete project into eight major phases.  
  
Each phase must have a clearly defined scope, deliverables, dependencies, tests, acceptance criteria and completion report.  
  
PHASE 1 — CUSTOM GAME ENGINE  
  
Build the game-specific engine/runtime.  
  
Implement the core rendering, scene, resource, input, camera, asset, animation, audio and physics integration architecture, along with essential developer tools.  
  
Establish the build pipeline and initial verification infrastructure.  
  
Deliver a working engine with a demonstrable 3D test scene, imported assets, lighting, materials, camera control and engine diagnostics.  
  
No full basketball gameplay is required yet.  
  
PHASE 2 — 3D WORLD AND ASSET PIPELINE  
  
Integrate the selected production-quality assets.  
  
Build basketball courts, hoops, balls, player characters, environments, materials, textures, lighting and camera presentation.  
  
Establish the character model, rig and animation import pipelines.  
  
Create visually convincing playable environments.  
  
PHASE 3 — CHARACTER CONTROLS, ANIMATION AND PHYSICS  
  
Implement responsive player controllers and the basketball simulation.  
  
Build dribbling, movement, crossovers, fakes, shooting, ball possession, collisions, jumping, landing, defensive movement and animation integration.  
  
Validate the physics interactions independently.  
  
PHASE 4 — CORE BASKETBALL GAMEPLAY  
  
Implement the full 1v1 attacker-defender game loop.  
  
Build scoring, possession management, alternating roles, shot contests, steals, blocks, layups, dunks, match timing, match results and opponent AI.  
  
Make the core game genuinely playable and enjoyable before expanding secondary systems.  
  
PHASE 5 — MULTIPLAYER AND GAME MODES  
  
Implement the multiplayer client-server architecture and actual online 1v1 play.  
  
Build matchmaking, synchronized actions, state management, disconnection handling and match validation.  
  
Implement the 1v1 Shooting Race, Practice Mode, AI matches and other approved modes.  
  
Validate multiplayer using multiple independent clients.  
  
PHASE 6 — UI, CUSTOMIZATION, PROGRESSION AND AUDIO  
  
Complete the game's menus, HUD, profiles, customization, rewards, career progression, court selection, settings and audio presentation.  
  
Integrate the complete sound design, music, environmental ambience, gameplay feedback and UI animations.  
  
Ensure all progression and customization features work.  
  
PHASE 7 — VISUAL POLISH, CONTENT AND OPTIMIZATION  
  
Improve the entire game experience.  
  
Refine lighting, materials, animation transitions, camera movement, player reactions, VFX, sound, court presentation, UI motion and gameplay feedback.  
  
Expand content where appropriate.  
  
Profile performance and remove unnecessary overhead.  
  
Improve controls, balance, network behaviour and overall responsiveness.  
  
PHASE 8 — FINAL QA, AUDIT AND RELEASE READINESS  
  
Conduct a comprehensive functional, technical and visual audit.  
  
Test every gameplay mode, control, interaction, UI element, physics behaviour, animation system, multiplayer flow and progression feature.  
  
Identify and fix bugs, broken interactions, visual defects, performance problems, synchronization errors and incomplete features.  
  
Verify the final build, packaging and deployment instructions.  
  
Produce a clear final audit report distinguishing verified functionality from anything that remains limited or incomplete.  
  
Do not declare the project complete simply because it builds successfully.  
  
13. ENGINEERING AND QUALITY REQUIREMENTS  
  
Maintain strong engineering standards throughout development.  
  
- Use modular, maintainable architecture.  
- Keep engine systems independent from basketball-specific game logic where practical.  
- Avoid circular dependencies.  
- Avoid unnecessary abstraction.  
- Use clear interfaces and data ownership.  
- Maintain consistent naming and project conventions.  
- Add automated tests for important systems.  
- Validate physics and game-state transitions.  
- Test asset loading and missing-resource handling.  
- Test network behaviour under simulated latency and disconnections.  
- Profile rendering and CPU/GPU workloads.  
- Fix problems discovered in previous phases before expanding.  
- Maintain documentation as the architecture evolves.  
  
Every phase must be tested using the actual implementation, not merely mocked demonstrations.  
  
Do not fabricate test results, benchmarks, platform compatibility or performance claims.  
  
14. VISUAL AND FUNCTIONAL ACCEPTANCE PHILOSOPHY  
  
The project must never settle for the appearance of functionality.  
  
A working basketball game requires more than a beautiful screenshot.  
  
Reject:  
  
- Static demonstrations presented as completed games.  
- Primitive placeholder characters in the final gameplay experience.  
- Fake multiplayer.  
- Non-functional menus.  
- Decorative controls with no actions.  
- Arbitrary shooting outcomes.  
- Ball physics that visibly malfunction.  
- Stiff, disconnected character animations.  
- Empty or unfinished environments.  
- Generic template interfaces.  
- Unverified compatibility claims.  
- Features advertised but not implemented.  
  
Prioritize the actual player experience.  
  
The finished result should feel cohesive, polished, interactive, competitive and genuinely enjoyable.  
  
15. YOUR FIRST ASSIGNMENT — PLANNING ONLY  
  
IMPORTANT: We are currently in the planning and architecture approval stage.  
  
Do not begin implementation.  
  
Do not create source code.  
  
Do not initialize the project.  
  
Do not install packages or dependencies.  
  
Do not clone repositories.  
  
Do not download assets.  
  
Do not create the `.skills/` directory.  
  
Do not begin Phase 1.  
  
Your only assignment is to thoroughly analyze this brief and produce a detailed, technically grounded master implementation plan.  
  
The plan must answer:  
  
A. Technical direction  
  
Inspect the available environment and identify the best technology stack for building the custom game engine.  
  
Evaluate plausible rendering APIs, programming languages, audio technologies, physics options, animation libraries, asset formats and networking approaches.  
  
Explain the advantages, disadvantages and compatibility implications of your final choices.  
  
Do not default to a technology simply because it is familiar.  
  
B. Complete architecture  
  
Provide the full proposed engine and game architecture.  
  
Identify the major systems, their responsibilities, their interfaces and dependencies.  
  
Explain how rendering, physics, animation, gameplay, networking, audio, UI and asset management communicate.  
  
Include architecture diagrams where useful.  
  
C. Detailed project structure  
  
Provide the proposed root-directory structure.  
  
Show the intended source directories, engine modules, game systems, tools, assets, tests, documentation, skills and repository-resource locations.  
  
Explain the responsibility of each major directory.  
  
Do not create it yet.  
  
D. Gameplay specification  
  
Define the gameplay loop and important game-state transitions.  
  
Specify how attacking, defending, shooting, stealing, blocking, ball possession, scoring, match timers, shooting races and AI behaviour will work.  
  
Identify the most important gameplay risks and how they will be addressed.  
  
E. Rendering and asset strategy  
  
Explain how the graphics engine will render the player characters, courts, ball, hoops, lighting, materials and animations.  
  
Define asset requirements, supported formats, import procedures and quality checks.  
  
Identify suitable legitimate asset sources, but do not download anything.  
  
F. GitHub Skills and repositories research strategy  
  
Create a complete skills/repository coverage matrix for every development discipline in this brief.  
  
Identify the kinds of repositories needed, relevant candidates where available, what each contributes, how it will be evaluated and which phases will use it.  
  
Do not clone anything at this stage.  
  
G. Multiplayer architecture  
  
Define the intended networking model, server responsibilities, client responsibilities, matchmaking, synchronization, latency handling, validation, persistence and testing.  
  
Clearly distinguish local development multiplayer from deployed online multiplayer.  
  
H. Eight-phase execution plan  
  
For every phase, specify:  
  
- Exact objectives.  
- Features and systems to implement.  
- Project directories and modules affected.  
- Required GitHub skills and repositories.  
- Asset dependencies.  
- Technical dependencies.  
- Implementation sequence.  
- Tests and validation.  
- Acceptance criteria.  
- Expected deliverables.  
- Risks and mitigation.  
- Explicit phase completion conditions.  
  
Make the sequence practical and dependency-aware. Identify tasks that can be developed independently and tasks that must wait for earlier systems.  
  
I. Quality assurance  
  
Define a continuous QA strategy with automated, manual, integration, visual, physics, multiplayer and performance tests.  
  
Establish meaningful acceptance criteria rather than arbitrary thresholds.  
  
Explain how each phase will be verified before progressing.  
  
J. Risk and feasibility assessment  
  
Identify technical uncertainties, difficult engineering areas, external dependencies, platform constraints and potential bottlenecks.  
  
Offer practical mitigations.  
  
Do not hide difficult aspects merely to make the plan look impressive.  
  
K. Final deliverables  
  
Define what the fully completed project will contain, including the executable application, source code, custom engine, content, documentation, tests and deployment instructions.  
  
16. FINAL INSTRUCTIONS  
  
Be thorough, technically specific and realistic.  
  
Do not give me a generic game-development roadmap.  
  
I expect a detailed engineering and production plan that explains what will be built, how it will be built, where it will be implemented, when it will be implemented and how its correctness and quality will be verified.  
  
The plan must be sufficiently detailed that subsequent implementation stages can be authorized using short phase-specific prompts without repeatedly explaining the entire project.  
  
Document important decisions and assumptions so they do not get lost between development stages. Only create file of this documentation.  
  
\*\*At the end, STOP and wait for my approval.\*\*  
  
No implementation is authorized at this stage.
