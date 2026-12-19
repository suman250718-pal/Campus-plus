# Campus Pulse

A student-friendly, offline-first web app that turns scattered campus announcements, syllabus snippets, emails, and personal tasks into a clear local action plan.

## Features

- **Overview Dashboard**: Today’s priorities sorted by overdue status, deadline, and urgency; upcoming deadlines; quick task entry; and direct paste-to-task box.
- **Local Paste-to-Task Parser**: Extracts concise titles, categories, estimated priorities, and explicit/common deadlines (`today`, `tomorrow`, weekdays, calendar dates) completely offline in the browser with no API keys or secrets. Vague or missing deadlines remain unset for student review.
- **Tasks View**: Search across titles, notes, and source text; filter by status (`Active`, `Overdue`, `No deadline`, `Completed`, `All`) and category; sort; add, edit, complete, or delete tasks.
- **Schedule View**: Groups upcoming deadlines by local calendar day and highlights overdue items alongside an unscheduled section.
- **Daily Routines**: Check-ins for meals, study blocks, and campus habits that reset automatically by local calendar day (`YYYY-MM-DD`).
- **Progress Visuals**: Weekly completion bar graph, Monthly Pulse Map calendar heatmap with clickable day breakdown, and Task-Category donut chart—all calculated from saved local data and distinguishing sample items from student-recorded activity.

## Run Locally

Requires Node.js (v18+ recommended; tested on Node v26.8.1). No `npm install` or external packages required.

```bash
npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173) in your browser.

## Deploy on Vercel

Configured via [vercel.json](file:///Users/sumanpal/Desktop/Abhijeet%20Sir%20solved%20Dpp/project%203/vercel.json) as a static bundle:
- **Build Command**: `npm run build`
- **Output Directory**: `dist`

To preview the production `dist/` bundle locally:

```bash
npm run preview
```

## Validate & Test

```bash
npm run check
```
