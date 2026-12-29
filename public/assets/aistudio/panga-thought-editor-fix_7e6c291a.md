# Fix: thought editor collapses when you start typing

Two small changes in two files. Remove the lines starting with `-`, add the lines starting with `+`. Unmarked lines only show where the change goes.

**Coding agent prompt:** "Apply these changes exactly. Change nothing else."

## 1. Editor collapsing behind the keyboard

File: `src/index.css`

````diff
@@ -2024,7 +2024,8 @@ body {
 
 /* Smooth slide transitions for panels */
 .slide-enter {
-  animation: slideUp 0.28s ease both;
+  /* "backwards" leaves no transform behind. A leftover transform makes fixed children (the thought editor) size to this panel. */
+  animation: slideUp 0.28s ease backwards;
 }
 
 @keyframes fadeIn {
````

## 2. "Add thought" button cut off at the right edge

File: `src/styles/panga-ui.css`

````diff
@@ -2677,7 +2677,8 @@ button.header-menu-profile-slot:hover {
   align-items: center;
   gap: 6px;
   flex-wrap: wrap;
-  flex-shrink: 0;
+  flex-shrink: 1;
+  min-width: 0;
 }
 .thought-font-btn {
   min-width: 36px;
````

## Check on your phone

1. Refresh the app while online.
2. Open the Thoughts side panel, tap **Add** and start typing.
3. The editor should fill the space above the keyboard, with the whole **Add thought** button visible.
