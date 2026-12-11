/**
 * How-to cues for every exercise, keyed by exercise id (ids are stable; see CLAUDE.md).
 * Plain Australian English, general guidance only: no medical claims. Machines differ between
 * gyms, so settings are written as "adjust until" rather than numbers.
 */
export interface HowToCues {
  /** 2-3 short cues: machine, bench, cable and grip settings, then body position. */
  setup: string[];
  /** 3-4 cues for one rep. */
  execution: string[];
  /** 1-2 common mistakes. */
  mistakes: string[];
}

const h = (setup: string[], execution: string[], mistakes: string[]): HowToCues => ({ setup, execution, mistakes });

export const HOWTO: Record<string, HowToCues> = {
  // Barbell main lifts and variants
  squat: h(
    ['Set the bar in the rack at about mid-chest height and set the safety arms just below your lowest squat depth.', 'Step under the bar so it sits across your upper back (not on your neck), grip just outside shoulder width, then step back.', 'Feet about shoulder width, toes turned out slightly.'],
    ['Take a big breath in and brace your trunk before you go down.', 'Sit down and slightly back, keeping your knees tracking in line with your toes.', 'Go as deep as you can with your heels down and your back flat.', 'Drive up through the middle of your foot and keep your chest up.'],
    ['Knees caving in on the way up.', 'Folding forward so the hips shoot up before the chest.']),
  front_squat: h(
    ['Set the bar in the rack at about collarbone height, with safety arms set just below your lowest depth.', 'Rest the bar on the front of your shoulders with your elbows high. Clean grip with fingers under the bar, or arms crossed.', 'Feet about shoulder width, toes turned out slightly.'],
    ['Brace your trunk and keep your elbows pointing forwards.', 'Sit straight down between your hips, keeping your chest tall.', 'Stand up by driving through the middle of your foot.'],
    ['Elbows dropping, which lets the bar roll forwards.', 'Heels lifting off the floor.']),
  deadlift: h(
    ['Load the bar with plates and stand with the bar over the middle of your feet, feet about hip width.', 'Bend down and grip just outside your legs. Use a double overhand or mixed grip.', 'Bring your shins to the bar, chest up and shoulders slightly in front of the bar.'],
    ['Take a breath, brace your trunk and pull the slack out of the bar.', 'Push the floor away and keep the bar close to your legs as it rises.', 'Stand tall by squeezing your glutes, without leaning back.', 'Lower under control by pushing your hips back first, then bending your knees.'],
    ['Jerking the bar off the floor with a rounded back.', 'Letting the bar drift away from your body.']),
  bench: h(
    ['Lie on the bench with your eyes under the bar. Feet flat on the floor, shoulder blades pulled back and down.', 'Grip a little wider than shoulder width with your wrists stacked over your forearms.', 'Unrack the bar and hold it over your shoulders with straight arms.'],
    ['Lower the bar under control to the middle of your chest, elbows about 45 degrees from your body.', 'Touch lightly, without bouncing, then press back up.', 'Keep your feet planted and your head, upper back and hips on the bench.'],
    ['Flaring the elbows straight out to the sides.', 'Bouncing the bar off your chest or lifting your hips off the bench.']),
  cg_bench: h(
    ['Lie on a flat bench with your eyes under the bar and your shoulder blades pulled back and down.', 'Grip with your hands about shoulder width apart. Going much narrower strains the wrists.', 'Feet flat on the floor.'],
    ['Lower the bar to your lower chest, keeping your elbows close to your sides.', 'Press up until your arms are straight.', 'Keep your wrists straight over your forearms the whole time.'],
    ['Hands too close together, which bends the wrists.', 'Bouncing the bar off your chest.']),
  incline_bench: h(
    ['Set the bench to a low to moderate incline, about 30 degrees.', 'Lie back with your eyes under the bar, feet flat and shoulder blades pulled back and down.', 'Grip a little wider than shoulder width.'],
    ['Lower the bar to your upper chest with control.', 'Press up and slightly back until your arms are straight over your shoulders.', 'Keep your hips on the bench.'],
    ['Setting the bench too steep, which turns it into a shoulder press.', 'Lifting your hips to push the bar up.']),
  ohp: h(
    ['Set the bar in the rack at about upper chest height.', 'Grip just outside shoulder width and hold the bar on the front of your shoulders with your elbows slightly in front of the bar.', 'Stand with your feet about hip width.'],
    ['Squeeze your glutes and brace your trunk.', 'Press the bar straight up, moving your head back slightly so the bar goes past your face.', 'Finish with the bar over your shoulders and your arms straight.', 'Lower to your shoulders under control.'],
    ['Leaning back and arching your lower back.', 'Pressing the bar out in front rather than straight up.']),
  row: h(
    ['Stand with the bar over the middle of your feet, feet about hip width.', 'Hinge forward at the hips until your torso is roughly 45 degrees, holding the bar with an overhand grip just outside your knees.', 'Keep your back flat and your knees soft.'],
    ['Pull the bar towards your lower ribs, leading with your elbows.', 'Squeeze your shoulder blades together at the top.', 'Lower the bar slowly until your arms are straight.'],
    ['Standing up as you pull, using momentum.', 'Rounding your lower back.']),
  hex_deadlift: h(
    ['Load the hex bar and step inside, with your feet about hip width.', 'Use the handles that suit you (the higher handles are easier to start from). Grip them in the middle.', 'Sit your hips down and keep your chest up.'],
    ['Brace your trunk and push the floor away.', 'Stand up tall, squeezing your glutes at the top.', 'Lower under control by pushing your hips back and bending your knees.'],
    ['Jerking the bar off the floor.', 'Leaning back at the top.']),

  // Smith machine
  smith_squat: h(
    ['Set the bar at about shoulder height and set the safety stops just below your lowest depth.', 'Place the bar across your upper back and put your feet slightly forward of the bar so your knees do not travel too far.', 'Twist the bar to unhook it.'],
    ['Brace your trunk and sit down, keeping your heels on the floor.', 'Go as deep as is comfortable.', 'Press up through the middle of your foot and rehook the bar when you finish.'],
    ['Feet directly under the bar, which pushes your knees forward and loads them.', 'Forgetting to rehook the bar between sets.']),
  smith_bench: h(
    ['Place a flat bench in the middle of the Smith machine so the bar lines up with your mid-chest.', 'Lie back with your feet flat and shoulder blades pulled back and down.', 'Grip a little wider than shoulder width and twist the bar to unhook it.'],
    ['Lower the bar to your mid-chest under control.', 'Press back up until your arms are straight.', 'Rehook the bar when you finish.'],
    ['Bench too far forward or back, so the bar path feels awkward.', 'Bouncing the bar off your chest.']),
  smith_ohp: h(
    ['Set a bench with a straight back support under the bar (or stand), and set the bar just below chin height.', 'Grip just outside shoulder width.', 'Set the safety stops just under your lowest bar position.'],
    ['Brace your trunk and unhook the bar.', 'Press straight up until your arms are straight.', 'Lower to about chin height under control.'],
    ['Arching your lower back to get the bar up.', 'Lowering the bar behind your head.']),
  smith_row: h(
    ['Set the bar at about knee height and stand facing it with your feet hip width.', 'Hinge forward until your torso is about 45 degrees, with a flat back.', 'Grip with an overhand grip just outside your knees and unhook the bar.'],
    ['Pull the bar towards your lower ribs.', 'Squeeze your shoulder blades together at the top.', 'Lower until your arms are straight, then rehook the bar when finished.'],
    ['Standing up as you pull.', 'Rounding your lower back.']),
  smith_split_squat: h(
    ['Set the bar at about shoulder height and rest it across your upper back.', 'Step one foot well forward of the bar and the other back, so your front shin stays near vertical at the bottom.', 'Twist to unhook the bar.'],
    ['Lower straight down until your back knee is just above the floor.', 'Keep your front heel down.', 'Drive up through your front foot.'],
    ['Front foot too close to the bar, pushing the knee far forward.', 'Leaning forward over the front leg.']),
  smith_rdl: h(
    ['Set the bar at about hip height and stand close to it with feet hip width.', 'Grip just outside your thighs and unhook the bar.', 'Soften your knees slightly and hold them in that position.'],
    ['Push your hips back and slide the bar down your thighs.', 'Lower until you feel a good stretch in the back of your legs, keeping your back flat.', 'Squeeze your glutes to stand tall.'],
    ['Rounding your back to get lower.', 'Bending your knees more as you go, turning it into a squat.']),
  smith_hip_thrust: h(
    ['Sit on the floor with your upper back against the side of a flat bench, under the Smith bar. Use a pad on the bar.', 'Roll the bar over your hips and plant your feet about hip width apart.', 'Set the bar so it sits across your hip creases.'],
    ['Tuck your chin and drive through your heels to lift your hips.', 'Stop when your hips are level with your knees and shoulders and squeeze your glutes.', 'Lower under control and twist to rehook the bar when you finish.'],
    ['Arching your lower back at the top instead of using your glutes.', 'Pushing through your toes.']),
  smith_incline: h(
    ['Set an adjustable bench to a low incline, about 30 degrees, centred under the bar.', 'Lie back with your feet flat and shoulder blades pulled back and down.', 'Grip a little wider than shoulder width and unhook the bar.'],
    ['Lower the bar to your upper chest under control.', 'Press up until your arms are straight.', 'Rehook the bar when you finish.'],
    ['Bench too steep, so the shoulders do most of the work.', 'Lifting your hips off the bench.']),
  smith_calf_raise: h(
    ['Place a low step or plate under the bar so the balls of your feet are on it.', 'Rest the bar across your upper back and unhook it.', 'Stand with your feet about hip width and your knees almost straight.'],
    ['Rise as high as you can on your toes.', 'Pause for a second at the top.', 'Lower slowly until your heels are below the step for a full stretch.'],
    ['Bouncing at the bottom.', 'Bending your knees to help lift.']),

  // Squat patterns, leg machines
  leg_press: h(
    ['Adjust the seat so your knees are bent about 90 degrees when your feet are on the platform. Sit all the way back.', 'Place your feet about shoulder width, in the middle of the platform, toes turned out slightly.', 'Release the safety handles when you are ready to start.'],
    ['Lower the platform under control until your knees are around 90 degrees, without your lower back lifting off the seat.', 'Push through the middle of your feet until your legs are nearly straight, without locking out hard.', 'Re-engage the safety handles when you finish.'],
    ['Lowering so deep that your hips curl off the seat.', 'Locking your knees out hard at the top.']),
  hack_squat: h(
    ['Stand on the platform with your shoulders under the pads and your back flat against the back pad.', 'Put your feet about shoulder width, a little forward on the platform, toes turned out slightly.', 'Release the safety handles.'],
    ['Lower under control until your thighs are about parallel with the platform, or as deep as is comfortable.', 'Keep your heels down and your back on the pad.', 'Push up through the middle of your feet, stopping just short of locking out.'],
    ['Heels lifting off the platform.', 'Knees caving inward on the way up.']),
  goblet_squat: h(
    ['Hold one dumbbell upright against your chest, with both hands cupped under the top end.', 'Feet about shoulder width, toes turned out slightly.', 'Keep your elbows pointing down.'],
    ['Brace your trunk and sit straight down between your hips.', 'Go as deep as you can with your heels down and chest tall.', 'Stand up by pushing through the middle of your feet.'],
    ['Leaning forward so the dumbbell drifts away from your chest.', 'Heels coming off the floor.']),
  kb_goblet_squat: h(
    ['Hold the kettlebell by the horns (the sides of the handle) against your chest, with the bell hanging below.', 'Feet about shoulder width, toes turned out slightly.', 'Keep your elbows tucked down.'],
    ['Brace your trunk and sit straight down between your hips.', 'Let your elbows drop inside your knees at the bottom.', 'Stand up by pushing through the middle of your feet.'],
    ['Letting the kettlebell pull you forward.', 'Rounding your lower back at the bottom.']),
  split_squat: h(
    ['Hold a dumbbell in each hand at your sides.', 'Step one foot forward and the other back in a long stance, so your front shin stays near vertical at the bottom.', 'Keep your feet roughly hip width apart side to side for balance.'],
    ['Lower straight down until your back knee is just above the floor.', 'Keep your front heel down and your chest tall.', 'Drive up through your front foot, then finish all reps before you swap legs.'],
    ['Stance too short, which pushes your front knee far forward.', 'Leaning forward and falling onto the front leg.']),
  bulgarian_split_squat: h(
    ['Stand about one long step in front of a bench, facing away from it, with a dumbbell in each hand.', 'Rest the top of one foot on the bench behind you.', 'Step your front foot out far enough that your shin is near vertical at the bottom.'],
    ['Lower straight down until your back knee is just above the floor.', 'Keep your front heel down and your trunk braced.', 'Drive up through your front foot, finishing all reps before you swap legs.'],
    ['Front foot too close to the bench, loading the front knee.', 'Pushing off the back foot instead of the front leg.']),
  db_lunge: h(
    ['Hold a dumbbell in each hand at your sides and stand tall.', 'Make sure you have a clear path of about 8 to 10 metres, or plan to step back to the start.', 'Keep your shoulders back and chest up.'],
    ['Take a long step forward and lower until your back knee is just above the floor.', 'Keep your front heel down and your front knee over your toes.', 'Push through your front foot to bring your back leg through into the next step.'],
    ['Steps that are too short, so the front knee travels far forward.', 'Letting your trunk lean forward.']),
  db_step_up: h(
    ['Choose a bench or box that puts your knee at about 90 degrees when your foot is on top.', 'Hold a dumbbell in each hand at your sides and stand in front of it.', 'Place your whole foot on the box.'],
    ['Drive through the heel of the top foot to stand up fully.', 'Bring the other foot up, or tap it on top and keep it light.', 'Lower under control with the same leg doing the work.', 'Finish all reps before you swap legs.'],
    ['Pushing off the bottom foot.', 'Box too high, so you lean forward and rush.']),
  barbell_lunge: h(
    ['Set the bar in the rack at about mid-chest height, with safety arms set low.', 'Rest the bar across your upper back and step back from the rack, with feet hip width.', 'Make sure you have clear space around you.'],
    ['Step forward into a long stance and lower until your back knee is just above the floor.', 'Keep your front heel down and your trunk braced.', 'Push back to the start, then swap legs.'],
    ['Short steps that push the front knee far over the toes.', 'Wobbling because of a stance that is too narrow side to side.']),
  bw_split_squat: h(
    ['Stand tall and step one foot forward and the other back into a long stance.', 'Keep your feet roughly hip width apart side to side.', 'Hold onto a support for balance if you need it.'],
    ['Lower straight down until your back knee is just above the floor.', 'Keep your front heel down.', 'Push up through your front foot, finishing all reps before you swap legs.'],
    ['Leaning forward onto the front leg.', 'Stance too short.']),
  leg_ext: h(
    ['Adjust the seat so your knees line up with the machine pivot and your back is supported.', 'Set the ankle pad just above your feet on the front of your shin.', 'Set the start position so your knees begin at about 90 degrees, and hold the side handles.'],
    ['Straighten your knees and squeeze your thighs at the top.', 'Pause briefly, then lower under control.', 'Keep your hips down in the seat.'],
    ['Swinging the weight up with momentum.', 'Lifting your hips off the seat.']),
  cable_leg_ext: h(
    ['Set the cable pulley to the lowest position with an ankle strap attached.', 'Sit on a bench or chair facing away from the cable, and strap the cable to the working ankle. Hold the bench or seat for support.', 'Move far enough forward that the cable has tension when your knee is bent.'],
    ['Start with your knee bent to about 90 degrees.', 'Straighten your knee until your leg is almost straight and squeeze your thigh.', 'Lower slowly back to the start.', 'Finish all reps, then swap legs.'],
    ['Leaning back to swing the weight up.', 'Using too much weight, so your thigh lifts off the seat.']),

  // Hinge patterns
  rdl: h(
    ['Stand with the bar in front of your thighs, held just outside your legs with an overhand grip.', 'Feet about hip width and knees slightly bent.', 'Lift your chest and set your shoulders back.'],
    ['Push your hips back and slide the bar down your thighs, keeping it close to your legs.', 'Lower until you feel a good stretch in the back of your legs, with your back flat.', 'Squeeze your glutes to stand tall.'],
    ['Rounding your back to get lower.', 'Bending your knees more as you lower, turning it into a squat.']),
  db_rdl: h(
    ['Hold a dumbbell in each hand in front of your thighs, palms facing you.', 'Feet about hip width and knees slightly bent.', 'Lift your chest and set your shoulders back.'],
    ['Push your hips back and slide the dumbbells down your legs.', 'Lower until you feel a stretch in the back of your legs, keeping your back flat.', 'Squeeze your glutes to stand tall.'],
    ['Letting the dumbbells drift forward.', 'Rounding your back at the bottom.']),
  sl_rdl: h(
    ['Stand on one leg with a soft bend in the knee. Hold a wall, rack or chair lightly if you need balance.', 'Keep your hips and shoulders square to the floor.', 'Reach the free leg back slightly.'],
    ['Hinge at your hips, sending your free leg back behind you as your chest lowers.', 'Lower until you feel a stretch in the back of the standing leg, keeping your back flat.', 'Squeeze your glute to stand tall, then finish all reps before you swap legs.'],
    ['Twisting your hips open as you lower.', 'Rounding your back to reach lower.']),
  good_morning: h(
    ['Set the bar in the rack at about upper chest height and place it across your upper back as for a squat.', 'Step back with feet about shoulder width and knees slightly bent.', 'Use a light load first.'],
    ['Brace your trunk and push your hips straight back.', 'Lower your chest until you feel a good stretch in the back of your legs, with a flat back.', 'Squeeze your glutes to stand tall.'],
    ['Rounding your back.', 'Going too heavy too soon.']),
  back_extension: h(
    ['Adjust the pad so it sits just below your hip bones, letting you bend freely at the hips.', 'Hook your heels under the rollers and stand with your legs straight.', 'Cross your arms over your chest, or hold a plate if you want more load.'],
    ['Lower your torso with control until you feel a stretch in your hamstrings.', 'Squeeze your glutes to lift until your body forms a straight line.', 'Stop at a straight line. Do not arch back past it.'],
    ['Swinging up with momentum.', 'Arching your lower back at the top.']),
  kb_swing: h(
    ['Place the kettlebell on the floor about 30 centimetres in front of you.', 'Stand with feet slightly wider than shoulder width and hinge forward to grip the handle with both hands.', 'Tilt the bell towards you, then tip it back between your legs to start.'],
    ['Snap your hips forward to stand tall and the bell floats up to chest height.', 'Let the bell swing back and hinge at the hips, keeping your back flat.', 'Keep your arms relaxed. The hips do the work.'],
    ['Squatting the movement instead of hinging.', 'Lifting the bell with your arms or leaning back at the top.']),
  cable_pull_through: h(
    ['Set the cable at the lowest position with a rope attachment.', 'Face away from the machine, straddle the cable and hold the rope between your legs.', 'Walk forward until the cable has tension, then stand with soft knees.'],
    ['Push your hips back and let the rope go behind you.', 'Stand tall by squeezing your glutes, driving your hips forward.', 'Keep your arms long and your back flat.'],
    ['Pulling with your arms.', 'Leaning back at the top.']),
  leg_curl: h(
    ['Adjust the seat or pad so your knees line up with the machine pivot.', 'Set the pad just above your heels (on the back of your lower leg) and the thigh pad snug against your legs.', 'Set the start position so your legs are almost straight.'],
    ['Curl your heels towards your glutes in a smooth movement.', 'Squeeze at the end, then lower slowly to the start.', 'Keep your hips down.'],
    ['Lifting your hips to swing the weight.', 'Dropping the weight quickly on the way down.']),
  cable_leg_curl: h(
    ['Set the cable pulley to the lowest position with an ankle strap on the working ankle.', 'Face the machine and hold onto a rack or support. Stand on the other leg with a soft knee.', 'Step back far enough to have tension in the cable.'],
    ['Curl your heel towards your glute, keeping your thigh still.', 'Squeeze at the top, then lower slowly.', 'Finish all reps, then swap legs.'],
    ['Swinging your thigh forward and back.', 'Leaning forward to help lift.']),
  db_leg_curl: h(
    ['Lie face down on a flat bench with your knees just off the end.', 'Hold a dumbbell between your feet. Start with a light weight and ask for help getting it in place if needed.', 'Hold the edge of the bench.'],
    ['Curl your heels towards your glutes, keeping your hips down.', 'Squeeze at the top, then lower slowly.', 'Stop before your legs are fully straight so the dumbbell stays controlled.'],
    ['Dropping the dumbbell on the way down.', 'Lifting your hips off the bench.']),
  band_leg_curl: h(
    ['Anchor a band low and loop the other end around your ankle, or anchor it to a sturdy object behind you while you lie face down.', 'Lie face down, or stand and hold a support if you prefer.', 'Step back so the band has tension at the start.'],
    ['Curl your heel towards your glute.', 'Squeeze at the top for a second.', 'Lower slowly. Do not let the band snap back.'],
    ['Letting the band pull your leg straight quickly.', 'Using a band that is not anchored securely.']),

  // Glute work
  hip_thrust: h(
    ['Sit on the floor with your upper back against the side of a flat bench. Roll the loaded bar over your hips, with a pad on the bar.', 'Plant your feet about hip width apart, so your shins are near vertical when your hips are up.', 'Position the bar across your hip creases.'],
    ['Tuck your chin and drive through your heels to lift your hips.', 'Stop when your hips are level with your knees and shoulders and squeeze your glutes.', 'Lower under control.'],
    ['Arching your lower back at the top to get higher.', 'Feet too far forward, which makes your hamstrings do the work.']),
  machine_hip_thrust: h(
    ['Sit on the machine with your upper back against the pad and the belt or pad across your hips.', 'Place your feet about hip width apart so your shins are near vertical at the top.', 'Adjust the seat or back pad until your hips line up with the pad.'],
    ['Drive through your heels to lift your hips.', 'Squeeze your glutes at the top, with your hips level with your knees.', 'Lower under control.'],
    ['Arching your lower back instead of using your glutes.', 'Pushing through your toes.']),
  db_hip_thrust: h(
    ['Sit on the floor with your upper back against the side of a flat bench and a dumbbell resting across your hips.', 'Use a pad or towel on your hips for comfort.', 'Plant your feet about hip width apart.'],
    ['Tuck your chin and drive through your heels to lift your hips.', 'Stop when your hips are level with your knees and shoulders.', 'Lower under control.'],
    ['Letting the dumbbell roll toward your stomach.', 'Arching your lower back at the top.']),
  db_glute_bridge: h(
    ['Lie on your back with your knees bent and your feet flat, about hip width apart.', 'Rest a dumbbell across your hips, held with both hands.', 'Keep your feet close enough that your shins are near vertical at the top.'],
    ['Tuck your ribs down and drive through your heels to lift your hips.', 'Squeeze your glutes at the top, with a straight line from your shoulders to your knees.', 'Lower under control.'],
    ['Arching your lower back.', 'Pushing through your toes.']),
  glute_bridge: h(
    ['Lie on your back with your knees bent and your feet flat on the floor, about hip width apart.', 'Rest your arms by your sides, palms down.', 'Keep your feet close enough that your shins are near vertical at the top.'],
    ['Tuck your ribs down and drive through your heels to lift your hips.', 'Squeeze your glutes at the top, with a straight line from your shoulders to your knees.', 'Lower slowly.'],
    ['Arching your lower back to get higher.', 'Pushing through your toes.']),
  sl_hip_thrust: h(
    ['Sit on the floor with your upper back against the side of a flat bench, or lie on the floor for a bridge version.', 'Plant one foot flat with your knee bent. Hold the other leg out straight or bent up over your hip.', 'Keep your hips square.'],
    ['Drive through the heel of the planted foot to lift your hips.', 'Squeeze your glute at the top, with your hips level.', 'Lower slowly. Finish all reps, then swap legs.'],
    ['Hips twisting or dropping to one side.', 'Arching your lower back at the top.']),
  hip_abduction: h(
    ['Sit in the machine with your back against the pad and your feet on the foot plates.', 'Place the pads on the outside of your knees. Adjust the starting width so you begin with a comfortable range.', 'Hold the side handles.'],
    ['Push your knees apart against the pads in a smooth movement.', 'Pause at the end and squeeze your glutes.', 'Let the pads come back slowly.'],
    ['Throwing the legs open with momentum.', 'Leaning forward to rock the weight out.']),
  cable_kickback: h(
    ['Set the cable pulley to the lowest position and attach an ankle strap to the working ankle.', 'Face the machine and hold onto it for support, leaning forward slightly.', 'Stand far enough back that there is tension in the cable.'],
    ['Kick your leg back and slightly up, keeping your knee soft.', 'Squeeze your glute at the top without arching your back.', 'Return slowly. Finish all reps, then swap legs.'],
    ['Arching your lower back to get the leg higher.', 'Swinging with momentum.']),
  band_hip_abduction: h(
    ['Loop a mini band around your legs just above your knees, or around your ankles for more load.', 'Lie on your side with your legs stacked and knees bent, or stand and hold a support.', 'Keep your hips stacked.'],
    ['Lift the top knee away from the bottom one without rolling your hips back.', 'Pause and squeeze your glute at the top.', 'Lower slowly.'],
    ['Rolling your hips backward to get more range.', 'Rushing the reps.']),

  // Calves
  calf_raise: h(
    ['Adjust the shoulder pads so you stand tall with the balls of your feet on the platform edge.', 'Feet about hip width, toes pointing forwards.', 'Release the safety and stand with your knees almost straight.'],
    ['Lower your heels as far as is comfortable for a full stretch.', 'Rise as high as you can on your toes.', 'Pause for a second at the top.'],
    ['Bouncing out of the bottom.', 'Bending your knees to help lift.']),
  seated_calf_raise: h(
    ['Sit and place the pads firmly across your lower thighs, just above your knees.', 'Place the balls of your feet on the platform and release the safety lever.', 'Adjust the pad height so there is a snug fit.'],
    ['Lower your heels for a full stretch.', 'Press up as high as you can on your toes and pause.', 'Lower slowly.'],
    ['Bouncing at the bottom.', 'Shortening the range of motion.']),
  leg_press_calf: h(
    ['Sit in the leg press with your legs almost straight and the balls of your feet on the lower edge of the platform.', 'Adjust the seat so you start with your knees just short of locked.', 'Keep your feet about hip width apart.'],
    ['Push the platform away by rising on your toes.', 'Pause at the top, then lower your heels for a full stretch.', 'Keep your knees almost straight throughout.'],
    ['Bending and straightening your knees, turning it into a leg press.', 'Locking your knees hard.']),
  barbell_calf_raise: h(
    ['Place a low step or plate in front of a rack, with the bar set at upper chest height.', 'Rest the bar across your upper back and step back, placing the balls of your feet on the step.', 'Stand with your knees almost straight.'],
    ['Lower your heels below the step for a full stretch.', 'Rise as high as you can on your toes and pause.', 'Lower slowly.'],
    ['Bouncing out of the bottom.', 'Using a load that makes you wobble. Hold a rack for balance if needed.']),
  db_calf_raise: h(
    ['Stand on the edge of a step or plate with the balls of your feet on it and a dumbbell in one or both hands.', 'Hold a rack or wall lightly with your free hand for balance.', 'Stand with your knees almost straight.'],
    ['Lower your heels below the step for a full stretch.', 'Rise as high as you can on your toes and pause.', 'Lower slowly.'],
    ['Bouncing at the bottom.', 'Leaning on the support instead of the working leg.']),
  db_seated_calf_raise: h(
    ['Sit on a bench or chair with your feet flat and a dumbbell resting on your thigh, just above your knee.', 'Place the balls of your feet on a plate or step so your heels can drop.', 'Hold the dumbbell with both hands.'],
    ['Lower your heels for a full stretch.', 'Rise as high as you can on your toes and pause.', 'Lower slowly.'],
    ['Letting the dumbbell slide towards your knee.', 'Bouncing and shortening the range.']),
  bw_calf_raise: h(
    ['Stand on the edge of a step with the balls of your feet on it. Hold a wall or rail for balance.', 'Feet about hip width apart, or use one foot for more challenge.', 'Stand tall with your knees almost straight.'],
    ['Lower your heels below the step for a full stretch.', 'Rise as high as you can on your toes and pause.', 'Lower slowly.'],
    ['Bouncing at the bottom.', 'Leaning on the rail instead of your calves.']),

  // Chest
  db_bench: h(
    ['Sit on the end of a flat bench with a dumbbell on each thigh, then lie back and bring them to chest height.', 'Plant your feet flat and pull your shoulder blades back and down.', 'Hold the dumbbells over your chest with straight arms.'],
    ['Lower the dumbbells under control until your upper arms are about level with the bench, elbows about 45 degrees from your body.', 'Press up until your arms are straight.', 'Keep your wrists stacked over your elbows.'],
    ['Flaring your elbows straight out to the sides.', 'Letting the dumbbells drift apart or wobble.']),
  machine_chest: h(
    ['Adjust the seat so the handles sit level with your mid-chest.', 'Sit with your back against the pad and your feet flat.', 'Hold the handles with your shoulder blades pulled back and down.'],
    ['Press the handles forward until your arms are almost straight.', 'Bring them back slowly until you feel a light stretch across your chest.', 'Keep your back against the pad.'],
    ['Seat too low or high, so the shoulders take over.', 'Letting your shoulders roll forward as you press.']),
  cable_chest_press: h(
    ['Set both cable pulleys to chest height and attach a handle to each.', 'Stand in the middle facing away from the machine, with one foot forward for balance.', 'Hold the handles with your elbows slightly behind your body.'],
    ['Press the handles forward until your arms are almost straight, meeting in front of your chest.', 'Return slowly until you feel a light stretch.', 'Keep your trunk braced.'],
    ['Leaning your whole body forward to push.', 'Letting your shoulders roll forward.']),
  db_floor_press: h(
    ['Lie on the floor with your knees bent and your feet flat.', 'Hold a dumbbell in each hand with your upper arms resting on the floor.', 'Hold the dumbbells over your chest with straight arms to start.'],
    ['Lower the dumbbells until your upper arms touch the floor, with your elbows about 45 degrees from your body.', 'Pause briefly without relaxing your shoulders.', 'Press back up to straight arms.'],
    ['Bouncing your arms off the floor.', 'Flaring your elbows out wide.']),
  push_up: h(
    ['Place your hands slightly wider than shoulder width, directly under your shoulders, with your feet together or hip width.', 'Make a straight line from your head to your heels (or knees if you need an easier version).', 'Brace your trunk and squeeze your glutes.'],
    ['Lower your chest to just above the floor, with your elbows about 45 degrees from your body.', 'Push the floor away until your arms are straight.', 'Keep your hips in line with your shoulders and heels.'],
    ['Hips sagging or piking up.', 'Flaring your elbows out wide.']),
  incline_db: h(
    ['Set an adjustable bench to a low incline, about 30 degrees.', 'Sit with a dumbbell on each thigh, then lie back and bring them to chest height.', 'Plant your feet and pull your shoulder blades back and down.'],
    ['Lower the dumbbells under control to the sides of your upper chest.', 'Press up until your arms are straight over your shoulders.', 'Keep your hips on the bench.'],
    ['Bench set too steep.', 'Letting the dumbbells drift apart or wobble.']),
  machine_incline: h(
    ['Adjust the seat so the handles sit level with your upper chest.', 'Sit with your back against the pad and your feet flat.', 'Hold the handles with your shoulder blades pulled back and down.'],
    ['Press the handles up and forwards until your arms are almost straight.', 'Return slowly until you feel a light stretch across your chest.', 'Keep your back against the pad.'],
    ['Seat too low, so the handles start behind your shoulders.', 'Shrugging your shoulders up to your ears.']),
  dip: h(
    ['Grip the parallel bars and lift yourself so your arms are straight and your body is upright.', 'Cross your ankles behind you, or bend your knees.', 'Lean your torso slightly forward to bias the chest.'],
    ['Lower yourself under control until your upper arms are about parallel to the floor, or as low as is comfortable.', 'Press up until your arms are straight.', 'Keep your shoulders down away from your ears.'],
    ['Dropping so low that your shoulders feel strained.', 'Swinging your legs for momentum.']),
  cable_fly: h(
    ['Set both pulleys to about shoulder height and attach a single handle to each.', 'Stand in the middle, staggered stance, with a slight forward lean.', 'Hold the handles with your arms out to the sides and a soft bend in your elbows.'],
    ['Bring your hands together in a wide arc in front of your chest.', 'Squeeze your chest at the end.', 'Return slowly with arms open until you feel a light stretch.'],
    ['Bending and straightening your elbows so it becomes a press.', 'Letting your arms go too far back behind your body.']),
  low_high_fly: h(
    ['Set both pulleys to the lowest position and attach a handle to each.', 'Stand in the middle with a staggered stance and lean forward slightly.', 'Hold the handles with your arms down and out to the sides, with soft elbows.'],
    ['Sweep your arms up and in, so your hands meet in front of your upper chest.', 'Squeeze your chest at the top.', 'Return slowly with control.'],
    ['Using your shoulders and a big lean to throw the handles up.', 'Bending your elbows more as you go.']),
  pec_deck: h(
    ['Adjust the seat so the handles or pads sit at about chest height.', 'Sit with your back against the pad and your feet flat.', 'Hold the handles or place your forearms on the pads, with a slight bend in your elbows.'],
    ['Bring the handles together in front of your chest in a smooth movement.', 'Squeeze your chest at the end.', 'Return slowly until you feel a light stretch.'],
    ['Letting your arms go too far back, which stresses the shoulders.', 'Shrugging your shoulders.']),
  db_fly: h(
    ['Lie on a flat bench with a dumbbell in each hand, held over your chest with palms facing each other.', 'Plant your feet and pull your shoulder blades back and down.', 'Soften your elbows with a slight bend and keep it the same throughout.'],
    ['Lower your arms out to the sides in a wide arc until you feel a stretch across your chest.', 'Bring the dumbbells back together over your chest.', 'Use a light weight and move slowly.'],
    ['Lowering too far, which strains the shoulders.', 'Using too much weight, which turns it into a press.']),

  // Shoulders
  db_ohp: h(
    ['Set a bench with an upright back support, or sit on a chair with a back.', 'Hold a dumbbell in each hand at shoulder height with your palms facing forward.', 'Plant your feet flat and brace your trunk.'],
    ['Press the dumbbells up until your arms are straight above your shoulders.', 'Lower slowly to about ear height.', 'Keep your ribs down and avoid arching your back.'],
    ['Arching your lower back to push the dumbbells up.', 'Letting your elbows flare far behind your body.']),
  machine_shoulder_press: h(
    ['Adjust the seat so the handles start at about shoulder height.', 'Sit with your back against the pad and your feet flat.', 'Hold the handles with your wrists stacked over your elbows.'],
    ['Press the handles up until your arms are almost straight.', 'Lower slowly back to shoulder height.', 'Keep your back against the pad.'],
    ['Seat too low, so the handles start below your shoulders.', 'Arching your lower back off the pad.']),
  landmine_press: h(
    ['Place one end of a barbell into a landmine attachment or wedge it securely in a corner. Add plates to the other end.', 'Stand facing the free end, holding it at your shoulder with one or both hands. Stagger your feet.', 'Brace your trunk.'],
    ['Press the bar up and forwards until your arm is straight.', 'Lower slowly to your shoulder.', 'Finish all reps on one side before you swap.'],
    ['Leaning back to push the bar.', 'Letting your trunk twist.']),
  kb_press: h(
    ['Hold the kettlebell by the handle at shoulder height, with the bell resting against your forearm (the rack position).', 'Stand with your feet about hip width and squeeze your glutes.', 'Brace your trunk.'],
    ['Press the kettlebell straight up until your arm is straight.', 'Lower slowly back to the rack position.', 'Finish all reps on one side before you swap.'],
    ['Leaning back to push the bell up.', 'Letting your wrist bend backwards.']),
  pike_push_up: h(
    ['Start in a push-up position, then walk your feet in so your hips are high and your body forms an upside-down V.', 'Place your hands slightly wider than shoulder width.', 'Keep your legs as straight as is comfortable.'],
    ['Bend your elbows to lower the top of your head towards the floor between your hands.', 'Press back up until your arms are straight.', 'Keep your hips high throughout.'],
    ['Flaring your elbows far out to the sides.', 'Letting your hips drop into a normal push-up.']),
  lateral_raise: h(
    ['Stand with a light dumbbell in each hand at your sides, feet about hip width.', 'Lean forward very slightly and soften your elbows.', 'Brace your trunk.'],
    ['Raise your arms out to the sides until they reach about shoulder height.', 'Lead with your elbows rather than your hands.', 'Lower slowly.'],
    ['Swinging your body to get the weight up.', 'Shrugging your shoulders towards your ears.']),
  cable_lateral: h(
    ['Set the pulley low and attach a single handle.', 'Stand side-on to the machine and hold the handle with the hand furthest from the cable, so the cable crosses in front of you.', 'Hold a support with the other hand if you like.'],
    ['Raise your arm out to the side until it reaches about shoulder height.', 'Lead with your elbow.', 'Lower slowly, finishing all reps before you swap sides.'],
    ['Leaning away to swing the handle up.', 'Shrugging your shoulder.']),
  machine_lateral: h(
    ['Adjust the seat so your shoulders line up with the machine pivot.', 'Sit with your back against the pad and rest your arms against the pads.', 'Set a light weight to start.'],
    ['Raise your arms out to the sides until they reach about shoulder height.', 'Lower slowly.', 'Keep your shoulders down away from your ears.'],
    ['Shrugging your shoulders.', 'Using momentum or leaning back.']),
  band_lateral: h(
    ['Stand on the middle of a band with feet about hip width and hold an end in each hand.', 'Lean forward very slightly and soften your elbows.', 'Choose a band that lets you lift to shoulder height with control.'],
    ['Raise your arms out to the sides to about shoulder height.', 'Lead with your elbows.', 'Lower slowly. Do not let the band pull your arms down.'],
    ['Shrugging your shoulders.', 'Using momentum.']),
  db_rear_delt_fly: h(
    ['Hold a light dumbbell in each hand and hinge forward at your hips until your torso is nearly parallel to the floor.', 'Or sit on the end of a bench and lean forward over your thighs.', 'Let your arms hang below your shoulders with a soft bend in your elbows.'],
    ['Raise your arms out to the sides, leading with your elbows.', 'Squeeze between your shoulder blades at the top.', 'Lower slowly.'],
    ['Using too much weight and swinging your back.', 'Pulling your shoulders up towards your ears.']),
  machine_rear_delt: h(
    ['Adjust the seat so the handles are at about shoulder height.', 'Sit facing the pad with your chest against it and hold the handles with your palms facing each other or down.', 'Set a light weight to start.'],
    ['Pull the handles out and back in a wide arc, leading with your elbows.', 'Squeeze between your shoulder blades.', 'Return slowly.'],
    ['Shrugging your shoulders.', 'Pulling with your hands and arms instead of your rear shoulders.']),
  face_pull: h(
    ['Set the cable pulley at about face height and attach a rope.', 'Take hold of the rope with palms facing each other, step back and stand with soft knees.', 'Use a light weight.'],
    ['Pull the rope towards your face, with your hands going apart to either side of your head.', 'Squeeze between your shoulder blades at the end.', 'Return slowly until your arms are straight.'],
    ['Leaning back and using body momentum.', 'Using a weight so heavy your elbows drop low.']),
  band_pull_apart: h(
    ['Hold a light band in front of you at chest height with your hands about shoulder width apart, palms down.', 'Stand tall with your arms straight and your ribs down.', 'Choose a band you can control.'],
    ['Pull the band apart by moving your hands out to the sides.', 'Squeeze between your shoulder blades at the end.', 'Return slowly.'],
    ['Arching your back to get more range.', 'Shrugging your shoulders.']),

  // Back: vertical pulls
  pulldown: h(
    ['Adjust the thigh pad so it holds you firmly in the seat with your thighs under it.', 'Grip the bar with an overhand grip a little wider than shoulder width.', 'Sit tall with a slight lean back.'],
    ['Pull your shoulder blades down first, then bring the bar to your upper chest.', 'Drive your elbows down towards your sides.', 'Return the bar slowly until your arms are straight.'],
    ['Leaning right back and swinging the weight.', 'Pulling the bar behind your head.']),
  neutral_pulldown: h(
    ['Attach a close-grip or neutral-grip handle to the lat pulldown cable.', 'Adjust the thigh pad so it holds you firmly in the seat.', 'Sit tall with a slight lean back and hold the handle with palms facing each other.'],
    ['Pull your shoulder blades down, then bring the handle to your upper chest.', 'Keep your elbows close to your sides.', 'Return slowly until your arms are straight.'],
    ['Swinging your torso back.', 'Letting the handle yank your shoulders up on the way back.']),
  pull_up: h(
    ['Grip the bar with an overhand grip a little wider than shoulder width.', 'Hang with your arms straight and your shoulders pulled down away from your ears.', 'Cross your ankles behind you, or keep your legs still.'],
    ['Pull your shoulder blades down, then pull your elbows towards your sides.', 'Bring your chin over the bar.', 'Lower under control until your arms are straight.'],
    ['Kipping or swinging to get over the bar.', 'Only going halfway down.']),
  chin_up: h(
    ['Grip the bar with an underhand grip about shoulder width apart.', 'Hang with your arms straight and your shoulders pulled down away from your ears.', 'Keep your legs still.'],
    ['Pull your elbows down towards your sides until your chin is over the bar.', 'Keep your chest up.', 'Lower under control until your arms are straight.'],
    ['Swinging or kipping to get over the bar.', 'Only going halfway down.']),
  band_pulldown: h(
    ['Anchor a band high on a pull-up bar or sturdy anchor, and kneel or stand facing it.', 'Hold the band ends or loops with your arms straight overhead, hands a bit wider than shoulders.', 'Choose a band that gives tension at the top.'],
    ['Pull your shoulder blades down first.', 'Drive your elbows down towards your sides.', 'Return slowly until your arms are straight.'],
    ['Leaning back and swinging.', 'Letting the band snap back up.']),
  straight_arm_pulldown: h(
    ['Set the cable pulley high and attach a straight bar or rope.', 'Stand facing the machine and hold the bar with straight arms, hands about shoulder width.', 'Hinge forward slightly and step back to get tension.'],
    ['Keep your arms almost straight and pull the bar down in an arc to your thighs.', 'Squeeze your lats at the bottom.', 'Return slowly to the start.'],
    ['Bending your elbows so it becomes a pushdown.', 'Standing so upright that the back does not get a stretch.']),

  // Back: horizontal pulls
  cable_row: h(
    ['Attach a handle (a V-grip or straight bar) to the low pulley and sit with your feet on the foot plates.', 'Sit tall with your knees slightly bent and hold the handle with straight arms.', 'Pull your shoulder blades back and down.'],
    ['Pull the handle to your lower ribs, leading with your elbows.', 'Squeeze your shoulder blades together at the end.', 'Return slowly until your arms are straight and you feel a stretch.'],
    ['Rocking your torso back and forth to move the weight.', 'Shrugging your shoulders.']),
  machine_row: h(
    ['Adjust the seat so the chest pad sits against your chest and you can reach the handles with straight arms.', 'Plant your feet and sit tall.', 'Hold the handles with your shoulder blades pulled back and down.'],
    ['Pull the handles towards your body, leading with your elbows.', 'Squeeze your shoulder blades together at the end.', 'Return slowly until your arms are straight.'],
    ['Leaning back and using body momentum.', 'Shrugging your shoulders up.']),
  db_row: h(
    ['Place one knee and the same-side hand on a flat bench, with the other foot on the floor.', 'Hold a dumbbell in your free hand, with your arm hanging straight below your shoulder.', 'Keep your back flat and parallel to the floor.'],
    ['Pull the dumbbell towards your hip, leading with your elbow.', 'Squeeze your shoulder blade at the top.', 'Lower slowly to a full stretch. Finish all reps before you swap sides.'],
    ['Twisting your trunk to pull the dumbbell up.', 'Pulling towards your shoulder instead of your hip.']),
  db_bent_row: h(
    ['Hold a dumbbell in each hand and hinge forward at your hips until your torso is about 45 degrees.', 'Keep your knees soft and your back flat.', 'Let your arms hang below your shoulders.'],
    ['Pull both dumbbells towards your hips, leading with your elbows.', 'Squeeze your shoulder blades together at the top.', 'Lower slowly to a full stretch.'],
    ['Standing up as you pull.', 'Rounding your lower back.']),
  cs_db_row: h(
    ['Set an adjustable bench to a low or moderate incline and lie face down on it with your chest supported.', 'Hold a dumbbell in each hand, with your arms hanging straight down.', 'Plant your feet on the floor.'],
    ['Pull both dumbbells towards your hips, leading with your elbows.', 'Squeeze your shoulder blades together at the top.', 'Lower slowly to a full stretch.'],
    ['Lifting your chest off the bench to help the pull.', 'Shrugging your shoulders.']),
  landmine_row: h(
    ['Place one end of a barbell into a landmine attachment or wedge it securely in a corner. Add plates to the other end.', 'Straddle the bar, hinge forward with a flat back and hold a handle or the bar just behind the plates.', 'Keep your knees soft.'],
    ['Pull the plates towards your chest, leading with your elbows.', 'Squeeze your shoulder blades together at the top.', 'Lower slowly until your arms are straight.'],
    ['Standing up to jerk the weight.', 'Rounding your lower back.']),
  inverted_row: h(
    ['Set a barbell in a rack at about waist height, or use a sturdy bar or Smith bar.', 'Lie under the bar and grip it with an overhand grip a little wider than shoulder width.', 'Walk your feet forward until your body forms a straight line. Bend your knees for an easier version.'],
    ['Squeeze your glutes and keep your body straight.', 'Pull your chest up to the bar, leading with your elbows.', 'Lower slowly until your arms are straight.'],
    ['Letting your hips sag.', 'Pulling with your head and neck.']),
  band_row: h(
    ['Anchor a band at about chest height, or loop it around a sturdy post.', 'Hold the band ends and step back until there is tension, with your arms straight and feet hip width.', 'Stand tall with your shoulder blades set back and down.'],
    ['Pull your hands towards your lower ribs, leading with your elbows.', 'Squeeze your shoulder blades together.', 'Return slowly until your arms are straight.'],
    ['Leaning back to pull.', 'Letting the band snap back.']),
  db_shrug: h(
    ['Hold a dumbbell in each hand at your sides, with your arms straight.', 'Stand tall with your feet about hip width.', 'Look straight ahead.'],
    ['Lift your shoulders straight up towards your ears.', 'Pause for a second at the top.', 'Lower slowly.'],
    ['Rolling your shoulders in circles.', 'Moving your head forward as you shrug.']),
  barbell_shrug: h(
    ['Hold a barbell in front of your thighs with an overhand grip, hands about shoulder width apart.', 'Stand tall with your feet about hip width.', 'Look straight ahead.'],
    ['Lift your shoulders straight up towards your ears.', 'Pause for a second at the top.', 'Lower slowly.'],
    ['Rolling your shoulders in circles.', 'Using a weight so heavy that you bend your arms to help.']),

  // Biceps
  curl: h(
    ['Stand tall with a dumbbell in each hand, arms by your sides and palms facing forward.', 'Feet about hip width and knees slightly soft.', 'Keep your elbows against your sides.'],
    ['Curl the dumbbells up, keeping your upper arms still.', 'Squeeze your biceps at the top.', 'Lower slowly until your arms are straight.'],
    ['Swinging your body to get the weight up.', 'Letting your elbows drift forward.']),
  incline_db_curl: h(
    ['Set an adjustable bench to about 45 to 60 degrees and sit back against it.', 'Hold a dumbbell in each hand with your arms hanging straight down behind your torso.', 'Keep your shoulders against the bench.'],
    ['Curl the dumbbells up, keeping your upper arms still.', 'Squeeze your biceps at the top.', 'Lower slowly until your arms are straight and you feel a stretch.'],
    ['Letting your elbows move forward.', 'Using a weight that is too heavy for the stretched position.']),
  cable_curl: h(
    ['Set the pulley to the lowest position and attach a straight bar or EZ-bar handle.', 'Stand facing the machine with feet about hip width and the bar in an underhand grip.', 'Step back so there is tension on the cable.'],
    ['Curl the bar up, keeping your elbows by your sides.', 'Squeeze your biceps at the top.', 'Lower slowly until your arms are straight.'],
    ['Leaning back to swing the bar up.', 'Letting your elbows drift forward.']),
  machine_curl: h(
    ['Adjust the seat so your upper arms rest flat on the pad and your elbows line up with the machine pivot.', 'Sit with your chest against the pad and hold the handles.', 'Set a light weight to start.'],
    ['Curl the handles up towards your shoulders.', 'Squeeze your biceps at the top.', 'Lower slowly until your arms are almost straight.'],
    ['Lifting your elbows off the pad.', 'Dropping the weight quickly.']),
  ez_curl: h(
    ['Hold an EZ-bar with an underhand grip on the angled sections, with your hands about shoulder width apart.', 'Stand tall with feet about hip width and your elbows against your sides.', 'Let your arms hang straight.'],
    ['Curl the bar up, keeping your upper arms still.', 'Squeeze your biceps at the top.', 'Lower slowly until your arms are straight.'],
    ['Swinging your body to get the bar up.', 'Letting your elbows drift forward.']),
  barbell_curl: h(
    ['Hold a barbell with an underhand grip, hands about shoulder width apart.', 'Stand tall with feet about hip width and your elbows against your sides.', 'Let your arms hang straight.'],
    ['Curl the bar up, keeping your upper arms still.', 'Squeeze your biceps at the top.', 'Lower slowly until your arms are straight.'],
    ['Swinging your body and leaning back.', 'Letting your elbows drift forward.']),
  band_curl: h(
    ['Stand on the middle of a band with feet about hip width and hold an end in each hand with an underhand grip.', 'Keep your elbows against your sides.', 'Choose a band that you can control for the full set.'],
    ['Curl your hands up towards your shoulders, keeping your upper arms still.', 'Squeeze your biceps at the top.', 'Lower slowly. Do not let the band pull your arms down.'],
    ['Swinging your body.', 'Letting your elbows drift forward.']),
  db_hammer_curl: h(
    ['Stand tall with a dumbbell in each hand, arms by your sides and palms facing your body.', 'Feet about hip width and knees slightly soft.', 'Keep your elbows against your sides.'],
    ['Curl the dumbbells up, keeping your palms facing each other.', 'Squeeze at the top.', 'Lower slowly until your arms are straight.'],
    ['Swinging your body to get the weight up.', 'Letting your elbows drift forward.']),
  rope_hammer_curl: h(
    ['Set the pulley to the lowest position and attach a rope.', 'Stand facing the machine, hold the rope with your palms facing each other, and step back for tension.', 'Keep your elbows against your sides.'],
    ['Curl the rope up towards your shoulders, keeping your palms facing each other.', 'Squeeze your biceps at the top.', 'Lower slowly until your arms are straight.'],
    ['Leaning back to swing the rope.', 'Letting your elbows drift forward.']),

  // Triceps
  pushdown: h(
    ['Set the pulley high and attach a rope, straight bar or V-bar.', 'Stand close to the machine with your feet hip width and a slight forward lean.', 'Hold the handle at chest height with your elbows tucked against your sides.'],
    ['Push the handle down until your arms are straight.', 'Squeeze your triceps at the bottom.', 'Return slowly until your forearms are just past parallel with the floor.'],
    ['Letting your elbows flare or drift forward.', 'Leaning over the bar to push it down with body weight.']),
  machine_triceps_ext: h(
    ['Adjust the seat so your elbows line up with the machine pivot.', 'Sit with your back against the pad and hold the handles, or rest your arms on the pad.', 'Set a light weight to start.'],
    ['Press the handles down or forward until your arms are straight.', 'Squeeze your triceps at the end.', 'Return slowly.'],
    ['Lifting your elbows or shoulders off the pad.', 'Using body momentum.']),
  band_pushdown: h(
    ['Anchor a band high on a pull-up bar or a sturdy anchor point.', 'Stand facing it, hold the band ends and tuck your elbows against your sides.', 'Step back so the band has tension at the start.'],
    ['Push your hands down until your arms are straight.', 'Squeeze your triceps at the bottom.', 'Return slowly with your elbows still against your sides.'],
    ['Letting your elbows drift forward.', 'Letting the band snap back up.']),
  db_triceps_ext: h(
    ['Sit or stand tall and hold one dumbbell in both hands, with your hands cupped under the top end.', 'Lift the dumbbell overhead with straight arms.', 'Keep your elbows pointing forwards and close to your head.'],
    ['Lower the dumbbell behind your head by bending your elbows.', 'Keep your upper arms still and pointing up.', 'Press up until your arms are straight.'],
    ['Letting your elbows flare out wide.', 'Arching your lower back.']),
  cable_triceps_ext: h(
    ['Set the pulley to a low or mid position and attach a rope.', 'Face away from the machine, take the rope over your head with your elbows bent, and step forward for tension.', 'Take a split stance for balance.'],
    ['Straighten your arms to extend the rope forward and up.', 'Keep your upper arms still and close to your head.', 'Return slowly until you feel a stretch.'],
    ['Letting your elbows flare out wide.', 'Arching your lower back.']),
  skull_crusher: h(
    ['Lie on a flat bench with an EZ-bar or barbell held over your chest with straight arms.', 'Grip about shoulder width. An EZ-bar is easier on the wrists.', 'Keep your feet planted on the floor.'],
    ['Bend your elbows to lower the bar towards your forehead, keeping your upper arms still.', 'Stop just above your forehead.', 'Straighten your arms to return to the start.'],
    ['Letting your elbows flare wide.', 'Using too much weight. Keep it controlled.']),
  db_skull_crusher: h(
    ['Lie on a flat bench with a dumbbell in each hand, held over your chest with straight arms and palms facing each other.', 'Keep your feet planted on the floor.', 'Start with a light weight.'],
    ['Bend your elbows to lower the dumbbells towards the sides of your head, keeping your upper arms still.', 'Stop just above your head.', 'Straighten your arms to return to the start.'],
    ['Letting your elbows flare wide.', 'Swinging your upper arms to help lift.']),
  bench_dip: h(
    ['Sit on the edge of a bench with your hands next to your hips, fingers pointing forward.', 'Slide your hips off the bench and place your heels on the floor, with your knees bent for an easier version.', 'Keep your shoulders down.'],
    ['Bend your elbows to lower your hips towards the floor, with your elbows pointing back.', 'Lower until your upper arms are about parallel to the floor, or less.', 'Press back up until your arms are straight.'],
    ['Lowering too far, which strains the shoulders.', 'Letting your hips drift away from the bench.']),

  // Core
  cable_crunch: h(
    ['Set the pulley high and attach a rope.', 'Kneel facing the machine and hold the rope beside your head, with your hips above your knees.', 'Keep your hips still throughout.'],
    ['Curl your ribs down towards your hips, rounding your spine.', 'Squeeze your abs at the bottom.', 'Return slowly.'],
    ['Pulling with your arms.', 'Sitting back on your heels instead of curling your trunk.']),
  machine_crunch: h(
    ['Adjust the seat so the pad or handles line up with your upper chest and your hips are at the pivot.', 'Sit and hold the handles, or rest your arms on the pad.', 'Set a light weight to start.'],
    ['Curl your ribs towards your hips.', 'Squeeze your abs at the end.', 'Return slowly.'],
    ['Pulling with your arms.', 'Using momentum to swing the weight.']),
  weighted_crunch: h(
    ['Lie on your back with your knees bent and your feet flat on the floor.', 'Hold a light weight against your chest with both hands.', 'Keep your lower back relaxed against the floor.'],
    ['Curl your head and shoulders off the floor by bringing your ribs towards your hips.', 'Squeeze your abs at the top.', 'Lower slowly.'],
    ['Pulling on your neck.', 'Using momentum to swing up.']),
  crunch: h(
    ['Lie on your back with your knees bent and your feet flat on the floor.', 'Place your hands across your chest, or lightly behind your head.', 'Keep your lower back relaxed against the floor.'],
    ['Curl your head and shoulders off the floor by bringing your ribs towards your hips.', 'Squeeze your abs at the top.', 'Lower slowly.'],
    ['Pulling on your neck.', 'Using momentum to swing up.']),
  hanging_leg_raise: h(
    ['Hang from a pull-up bar with an overhand grip and your arms straight.', 'Pull your shoulders down away from your ears.', 'Keep your legs together and still.'],
    ['Raise your knees or straight legs up, curling your pelvis towards your ribs.', 'Squeeze your abs at the top.', 'Lower slowly, without swinging.'],
    ['Swinging your body for momentum.', 'Only lifting your legs without curling your pelvis.']),
  lying_leg_raise: h(
    ['Lie on your back with your legs straight and your hands under your hips or by your sides.', 'Press your lower back lightly into the floor.', 'Keep your legs together.'],
    ['Raise your legs up until they are about vertical, keeping your lower back in contact with the floor.', 'Lower slowly, stopping before your lower back arches off the floor.', 'Bend your knees if you cannot control the lowering.'],
    ['Letting your lower back arch off the floor.', 'Dropping your legs quickly.']),
  db_side_bend: h(
    ['Stand tall with a dumbbell in one hand at your side, feet about hip width.', 'Keep your other hand lightly on your hip.', 'Look straight ahead.'],
    ['Lean to the side of the dumbbell, letting it slide down your leg.', 'Return to upright by squeezing the muscles on the opposite side of your trunk.', 'Finish all reps, then swap sides.'],
    ['Leaning forward or backwards instead of straight to the side.', 'Using a weight so heavy you lose control.']),
  landmine_twist: h(
    ['Place one end of a barbell into a landmine attachment or wedge it securely in a corner. Add plates to the other end.', 'Stand facing the bar, holding the free end at chest height with both hands. Feet about shoulder width.', 'Keep your arms almost straight.'],
    ['Turn your trunk to swing the bar down to one side of your hip.', 'Pivot your feet and keep your hips turning with the bar.', 'Reverse the arc to the other side, moving under control.'],
    ['Swinging with your arms rather than turning your trunk.', 'Moving so fast that you lose control of the bar.']),
};
