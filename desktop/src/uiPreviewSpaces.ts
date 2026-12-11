/**
 * Spaces fixtures for UI preview only (`?spaces=overview|threads|timeline|people|files|configure|building`).
 * Mirrors the Figma frames in section 295:214679. `spacesPreview()` is false in a normal build, so the one
 * dynamic import of this file is dropped with it.
 */
import type { Bootstrap } from "./desktopApi.ts";
import type { Attachment, Conversation, Message, Person } from "./types.ts";
import type { Space, SpaceTab } from "./spaces/spaceTypes.ts";
import { emptyBackfill } from "./spaces/spaceTypes.ts";

const ME = "ryan.hagerty@gmail.com";
const REVPASS_ICON = "data:image/svg+xml;utf8,%3Csvg%20version%3D%221.1%22%20id%3D%22Layer_1%22%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20xmlns%3Axlink%3D%22http%3A//www.w3.org/1999/xlink%22%20x%3D%220px%22%20y%3D%220px%22%20viewBox%3D%220%200%20790%201120%22%20style%3D%22enable-background%3Anew%200%200%20790%201120%3B%22%20xml%3Aspace%3D%22preserve%22%3E%20%3Cg%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M436.9%2C417.1c1.3%2C3.9%2C6.1%2C5.3%2C9.2%2C2.7c8.6-7.3%2C23.2-21.6%2C28.5-38.8c8.5-27.3-2.5-69%2C7.7-108.9%20c0.3-1.4-1.1-2.5-2.3-1.7c-21.9%2C13.5-37.5%2C28.8-46.5%2C47c-10%2C20.3-13.9%2C44.2-7.5%2C65.8L436.9%2C417.1z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M441.3%2C472.7c-1%2C3.8%2C3.4%2C6.7%2C6.5%2C4.3c7.8-5.9%2C34.5-26.8%2C49-41.8c21.1-21.9%2C41.9-79.6%2C53.2-102%20c1.2-2.3-1.4-4.7-3.6-3.4c-13.2%2C7.6-42.6%2C27.6-69.5%2C67.4C454.4%2C430.4%2C445%2C458.3%2C441.3%2C472.7z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M461.9%2C554.8c12.8-10.5%2C46.2-43.5%2C46.8-103c0-2.3-2.5-3.9-4.6-2.9c-53.8%2C27.2-82.2%2C72.3-91.8%2C90.1%20c-1.4%2C2.7%2C1.1%2C5.7%2C4%2C4.9c6.3-1.9%2C16.1-4.4%2C27.9-5.6c4.8-0.5%2C9.3%2C2.4%2C10.9%2C6.9c0.9%2C2.6%2C1.4%2C5.3%2C1.7%2C7.6%20C457%2C555.2%2C459.9%2C556.4%2C461.9%2C554.8z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M572.2%2C444.4c-8.6%2C2.4-28.9%2C9.2-41.8%2C22c-14.1%2C14-23.5%2C36.4-27.7%2C48.1c-1.1%2C3%2C2%2C5.8%2C4.9%2C4.5%20c9-4.2%2C24.3-12.5%2C36.6-24.5c17.8-17.4%2C27.3-38.6%2C30.7-47.2C575.5%2C445.6%2C574%2C443.9%2C572.2%2C444.4z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M558%2C511c-12.7%2C2.9-46.1%2C11.9-67.7%2C29.5c-17.4%2C14.2-27.1%2C29.4-31.8%2C38.6c-1.7%2C3.2%2C1.5%2C6.9%2C4.9%2C5.7%20c10.2-3.4%2C27.9-10.5%2C44.7-22.5c23.3-16.6%2C43.8-39.2%2C51.7-48.3C560.9%2C512.6%2C559.7%2C510.6%2C558%2C511z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M401%2C539.2c11.2-12.3%2C34-42%2C33.1-78.9c-1.3-54.8-29.9-99-37.3-109.5c-0.8-1.2-2.6-1.2-3.5%2C0%20c-7.4%2C10.5-36.2%2C54.7-37.4%2C109.5c-0.8%2C34.4%2C22.3%2C65.7%2C33.4%2C78.7C392.3%2C542.5%2C397.8%2C542.6%2C401%2C539.2z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M382.2%2C349.2c3.9-5.9%2C7.8-10.9%2C10.3-13.8c1.3-1.6%2C3.8-1.6%2C5.1%2C0c2.1%2C2.6%2C5.6%2C7%2C10.2%2C13.9%20c1.8%2C2.7%2C5.9%2C2%2C6.8-1.1c2.6-9.4%2C6.3-27.1%2C6.3-51.6c0-37.8-18.9-73.5-24.4-83c-0.7-1.1-2.3-1.1-2.9%2C0c-5.5%2C9.5-24.4%2C45.2-24.4%2C83%20c0%2C24.4%2C3.7%2C42.1%2C6.3%2C51.5C376.3%2C351.3%2C380.4%2C351.9%2C382.2%2C349.2z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M315.4%2C381c5.4%2C17.2%2C19.9%2C31.5%2C28.5%2C38.8c3.1%2C2.7%2C8%2C1.2%2C9.2-2.7l10.8-34c6.4-21.7%2C2.5-45.6-7.5-65.8%20c-8.9-18.2-24.6-33.4-46.5-47c-1.2-0.7-2.6%2C0.4-2.3%2C1.7C317.9%2C312%2C306.9%2C353.6%2C315.4%2C381z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M293.3%2C435.2c14.4%2C15%2C41.1%2C35.9%2C49%2C41.8c3.1%2C2.4%2C7.5-0.6%2C6.5-4.3c-3.7-14.4-13.1-42.3-35.5-75.5%20c-26.9-39.8-56.3-59.8-69.5-67.4c-2.2-1.3-4.8%2C1.1-3.6%2C3.4C251.3%2C355.6%2C272.2%2C413.3%2C293.3%2C435.2z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M483.4%2C588.8c-13.6%2C2-25%2C6.5-31.1%2C9.4c-2%2C0.9-4.1-0.8-3.8-2.9c1.3-7.5%2C2.7-22.3-1.9-40.6%20c-0.9-3.5-4.3-5.8-7.9-5.4c-26.2%2C3.2-43.5%2C16-43.7%2C16.1c-0.2-0.2-17.5-13-43.7-16.1c-3.6-0.4-7%2C1.9-7.9%2C5.4%20c-4.6%2C18.3-3.2%2C33.1-1.9%2C40.6c0.4%2C2.1-1.8%2C3.8-3.8%2C2.9c-6.2-2.8-17.5-7.3-31.1-9.4c-1.6-0.2-3%2C1.4-2.5%2C2.9%20c15%2C44.4%2C63.3%2C62.3%2C90.8%2C62.3h0.1c27.5%2C0%2C75.8-17.8%2C90.8-62.3C486.4%2C590.2%2C485%2C588.6%2C483.4%2C588.8z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M285.9%2C448.9c-2.1-1.1-4.6%2C0.5-4.6%2C2.9c0.6%2C59.6%2C34%2C92.6%2C46.8%2C103c2%2C1.6%2C4.9%2C0.4%2C5.2-2.1%20c0.3-2.3%2C0.8-5%2C1.7-7.6c1.6-4.5%2C6.1-7.4%2C10.9-6.9c11.8%2C1.2%2C21.5%2C3.7%2C27.9%2C5.6c2.9%2C0.9%2C5.4-2.2%2C4-4.9%20C368.1%2C521.2%2C339.7%2C476.1%2C285.9%2C448.9z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M282.4%2C519c2.9%2C1.4%2C6-1.4%2C4.9-4.5c-4.2-11.7-13.6-34.1-27.7-48.1c-12.9-12.9-33.2-19.6-41.8-22%20c-1.8-0.5-3.3%2C1.2-2.6%2C2.9c3.4%2C8.6%2C12.9%2C29.8%2C30.7%2C47.2C258.1%2C506.5%2C273.4%2C514.7%2C282.4%2C519z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M331.5%2C579c-4.7-9.1-14.4-24.4-31.8-38.6c-21.6-17.6-55-26.5-67.7-29.5c-1.7-0.4-2.9%2C1.6-1.7%2C2.9%20c7.9%2C9.1%2C28.4%2C31.7%2C51.7%2C48.3c16.8%2C12%2C34.5%2C19%2C44.7%2C22.5C330.1%2C585.9%2C333.2%2C582.2%2C331.5%2C579z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M450.2%2C689.4c0.9%2C1%2C2.6%2C0.5%2C2.7-0.8c0.9-7.2%2C1.6-24.2-11.1-34.6c-1.9-1.6-4.6-1.7-6.8-0.5%20c-5.3%2C3-10.9%2C4.9-14.4%2C5.9c-1.3%2C0.4-1.5%2C2-0.4%2C2.8C434.1%2C671.6%2C445.6%2C684%2C450.2%2C689.4z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M405.7%2C700.7c-1.5%2C1.4-1.7%2C3.8-0.5%2C5.5c12%2C17.2%2C20.5%2C26.6%2C24.9%2C31c1.8%2C1.9%2C4.9%2C1.6%2C6.4-0.5%20c4.4-6.1%2C12.3-19.3%2C12.5-37.1c0-1-0.4-2.1-1.1-2.9c-8.1-9.7-15-15.4-19.9-18.7c-3.4-2.3-8.1-0.7-9.5%2C3.2%20C416.6%2C686.4%2C412.9%2C693.6%2C405.7%2C700.7z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M484.3%2C727.7c-0.3-18.5-7.7-36.9-20.3-49.2c-1.4-1.3-3.6-0.2-3.4%2C1.7c0.8%2C6-0.1%2C12.9-1.3%2C19.9%20c-0.1%2C0.7%2C0.1%2C1.4%2C0.6%2C1.9c2.7%2C2.4%2C11.6%2C10.8%2C20.5%2C26.7C481.5%2C730.5%2C484.3%2C729.8%2C484.3%2C727.7z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M481.8%2C744.8c-6.1-13.1-14.6-23.3-19.7-28.8c-1.9-2-5.2-1.2-6%2C1.5c-2%2C6.7-6.2%2C18.1-14.2%2C28.4%20c-0.9%2C1.2-1.1%2C2.8-0.2%2C4.1c5.8%2C8.9%2C18.7%2C24.6%2C24.3%2C31.2c1.5%2C1.8%2C4.2%2C1.7%2C5.6-0.2c3.5-4.7%2C9-15%2C10.6-34.4%20C482.2%2C746.1%2C482.1%2C745.4%2C481.8%2C744.8z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M496.5%2C760.1c0.8%2C1.8%2C3.5%2C1.1%2C3.4-0.8c-0.5-6.9-2.1-16.7-7-24.9c-0.9-1.5-3.2-0.9-3.3%2C0.8%20c-0.1%2C2.1-0.4%2C4.7-0.9%2C7.6c-0.3%2C1.7%2C0%2C3.6%2C1%2C5C492.4%2C751.5%2C494.7%2C756.2%2C496.5%2C760.1z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M487.2%2C762.8c-1.1%2C6.9-3.9%2C18.4-10.5%2C27.6c-0.5%2C0.8-0.6%2C1.7-0.1%2C2.5c6.5%2C9.8%2C9.9%2C21.8%2C11.5%2C28.8%20c0.5%2C2%2C3.2%2C2.4%2C4.2%2C0.5c3.7-7.1%2C9.5-19.8%2C9.1-29.8c-0.4-11.9-6.3-23.8-10.1-30.4C490.3%2C760.2%2C487.5%2C760.8%2C487.2%2C762.8z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M437.7%2C827.4c5.4-4.7%2C16.8-15.9%2C23.9-33c0.6-1.5%2C0.4-3.4-0.5-4.7c-9.9-14.3-17.9-23.9-22.3-28.9%20c-2-2.3-5.6-2.2-7.5%2C0.1c-5%2C6-14.6%2C17.6-25.9%2C30.6c-1.3%2C1.5-1.6%2C3.8-0.7%2C5.6c8.5%2C15.4%2C21%2C26.1%2C26.8%2C30.5%20C433.4%2C829%2C436%2C828.9%2C437.7%2C827.4z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M454.3%2C864.2c0.5%2C1.8%2C2.6%2C2.4%2C4%2C1.3c5.8-4.9%2C18.5-16.3%2C24.6-28c0.4-0.7%2C0.5-1.6%2C0.4-2.4%20c-1.5-13.7-6.4-23.9-9.9-29.8c-1.6-2.6-5.4-2.6-6.9%2C0.1c-3.6%2C6.1-10.4%2C16.8-21.4%2C30c-1.1%2C1.3-1.2%2C3.1-0.5%2C4.6%20C450.1%2C850.2%2C453%2C859.3%2C454.3%2C864.2z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M482.6%2C850.2c-3.7%2C5-11.2%2C14.2-22.8%2C22.4c-2.4%2C1.7-4.2%2C4.1-5.4%2C6.8c-1.9%2C4.4-3.8%2C7.6-5.1%2C9.6%20c-0.6%2C1%2C0.3%2C2.3%2C1.4%2C1.9c4.7-1.3%2C13.5-4.6%2C21.7-12.8c9.1-9%2C11.7-20.6%2C12.4-27.1C485%2C849.8%2C483.3%2C849.1%2C482.6%2C850.2z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M497.5%2C823.8c-1.2%2C3.3-3%2C7-5.3%2C10.5c-1.6%2C2.4-2.5%2C5.3-2.3%2C8.2c0.1%2C1.9%2C0.2%2C4.3%2C0%2C6.9%20c-0.1%2C1.8%2C2.3%2C2.6%2C3.3%2C1.1c6.2-9.7%2C7.7-19.3%2C7.7-26C501%2C822.4%2C498.2%2C821.9%2C497.5%2C823.8z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M437.1%2C848.9c-1.3-1.9-4-2-5.4-0.2c-3.8%2C4.8-12%2C14.2-25.2%2C24.2c-1.5%2C1.1-1.8%2C3.3-0.7%2C4.8%20c3.6%2C4.8%2C6.9%2C8.7%2C9.4%2C11.6c2.9%2C3.3%2C7.7%2C4.1%2C11.4%2C1.9c4.8-2.8%2C11.3-7.1%2C16.7-12c2.7-2.4%2C3.9-6.2%2C3-9.7%20C443.8%2C859.9%2C439.8%2C852.8%2C437.1%2C848.9z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M441.7%2C888.4c-10.6%2C6.8-23.5%2C9.4-23.5%2C12.1c0%2C3.6%2C9.2%2C4.1%2C16.3%2C0.1c4-2.2%2C7.1-7.2%2C8.8-10.8%20C443.9%2C888.8%2C442.7%2C887.8%2C441.7%2C888.4z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M382.5%2C668.1c-2.3%2C1.7-3.3%2C4.7-2.5%2C7.4c2.7%2C8.7%2C8%2C14.1%2C11.6%2C16.8c2.3%2C1.8%2C5.5%2C1.8%2C7.8%2C0%20c3.5-2.6%2C8.5-7.7%2C11.2-17c0.7-2.5%2C0-5.3-2-6.9C400.8%2C662.2%2C389.9%2C662.6%2C382.5%2C668.1z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M369.9%2C659.3c-3.5-1-9.1-2.9-14.4-5.9c-2.2-1.2-4.9-1.1-6.8%2C0.5c-12.7%2C10.4-12%2C27.4-11.1%2C34.6%20c0.2%2C1.3%2C1.8%2C1.8%2C2.7%2C0.8c4.6-5.3%2C16-17.8%2C30-27.2C371.4%2C661.4%2C371.2%2C659.7%2C369.9%2C659.3z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M362.4%2C678c-4.9%2C3.3-11.8%2C9-19.9%2C18.7c-0.7%2C0.8-1.1%2C1.9-1.1%2C2.9c0.2%2C17.8%2C8%2C31%2C12.5%2C37.1%20c1.5%2C2.1%2C4.6%2C2.3%2C6.4%2C0.5c4.4-4.4%2C12.9-13.8%2C24.9-31c1.2-1.7%2C1-4-0.5-5.5c-7.2-7.1-10.9-14.4-12.8-19.5%20C370.5%2C677.3%2C365.9%2C675.7%2C362.4%2C678z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M326.5%2C678.5c-12.6%2C12.3-20%2C30.7-20.3%2C49.2c0%2C2.1%2C2.8%2C2.8%2C3.8%2C0.9c8.9-15.9%2C17.8-24.3%2C20.5-26.7%20c0.5-0.5%2C0.8-1.2%2C0.6-1.9c-1.2-7-2-13.9-1.3-19.9C330.1%2C678.4%2C327.8%2C677.2%2C326.5%2C678.5z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M324.5%2C781.3c5.6-6.6%2C18.6-22.3%2C24.3-31.2c0.8-1.3%2C0.7-2.9-0.2-4.1c-8-10.3-12.2-21.7-14.2-28.4%20c-0.8-2.7-4.1-3.5-6-1.5c-5.1%2C5.5-13.6%2C15.7-19.7%2C28.8c-0.3%2C0.6-0.4%2C1.3-0.3%2C1.9c1.6%2C19.4%2C7.1%2C29.7%2C10.6%2C34.4%20C320.3%2C783%2C323%2C783%2C324.5%2C781.3z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M297.6%2C734.3c-4.9%2C8.3-6.5%2C18-7%2C24.9c-0.1%2C2%2C2.6%2C2.6%2C3.4%2C0.8c1.8-3.9%2C4.2-8.6%2C6.8-12.3c1-1.5%2C1.4-3.3%2C1-5%20c-0.5-2.9-0.8-5.5-0.9-7.6C300.7%2C733.4%2C298.4%2C732.8%2C297.6%2C734.3z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M313.8%2C790.5c-6.6-9.2-9.3-20.7-10.5-27.6c-0.3-2.1-3.1-2.6-4.1-0.8c-3.9%2C6.6-9.7%2C18.5-10.1%2C30.4%20c-0.4%2C10%2C5.4%2C22.7%2C9.1%2C29.8c1%2C1.9%2C3.7%2C1.5%2C4.2-0.5c1.6-7%2C5-18.9%2C11.5-28.8C314.3%2C792.2%2C314.3%2C791.2%2C313.8%2C790.5z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M399.6%2C717.6c-2.5-2.1-6.2-2.1-8.6%2C0.1c-5.4%2C4.8-15.1%2C14.4-25.2%2C28.3c-1.5%2C2-1.6%2C4.7-0.4%2C6.9%20c8%2C15.6%2C20.5%2C25.3%2C26.5%2C29.2c2.1%2C1.4%2C4.8%2C1.4%2C7%2C0.1c5.9-3.6%2C17.9-12.5%2C26.3-29.4c1.1-2.2%2C0.9-4.8-0.5-6.8%20C413.8%2C730.9%2C404.7%2C722%2C399.6%2C717.6z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M352.8%2C827.4c1.8%2C1.5%2C4.3%2C1.6%2C6.2%2C0.2c5.8-4.4%2C18.3-15.1%2C26.8-30.5c1-1.8%2C0.7-4-0.7-5.6%20c-11.3-13-20.9-24.6-25.9-30.6c-1.9-2.4-5.5-2.4-7.5-0.1c-4.4%2C5-12.4%2C14.6-22.3%2C28.9c-1%2C1.4-1.2%2C3.2-0.5%2C4.7%20C336%2C811.5%2C347.4%2C822.7%2C352.8%2C827.4z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M307.6%2C837.4c6.1%2C11.7%2C18.8%2C23.1%2C24.6%2C28c1.4%2C1.2%2C3.5%2C0.5%2C4-1.3c1.3-4.9%2C4.2-13.9%2C9.6-24.2%20c0.8-1.5%2C0.6-3.3-0.5-4.6c-11-13.2-17.8-23.9-21.4-30c-1.5-2.6-5.3-2.7-6.9-0.1c-3.5%2C5.8-8.4%2C16-9.9%2C29.8%20C307.1%2C835.9%2C307.2%2C836.7%2C307.6%2C837.4z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M336.1%2C879.4c-1.2-2.7-3-5.1-5.4-6.8c-11.6-8.3-19.1-17.4-22.8-22.4c-0.8-1.1-2.5-0.4-2.3%2C0.9%20c0.7%2C6.4%2C3.3%2C18.1%2C12.4%2C27.1c8.3%2C8.1%2C17.1%2C11.5%2C21.7%2C12.8c1.2%2C0.3%2C2.1-0.9%2C1.4-1.9C339.9%2C887%2C338%2C883.8%2C336.1%2C879.4z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M300.5%2C842.5c0.2-2.9-0.6-5.8-2.3-8.2c-2.3-3.5-4.1-7.3-5.3-10.5c-0.7-1.9-3.4-1.3-3.4%2C0.7%20c0%2C6.7%2C1.4%2C16.3%2C7.7%2C26c1%2C1.5%2C3.4%2C0.8%2C3.3-1.1C300.3%2C846.8%2C300.4%2C844.4%2C300.5%2C842.5z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M393.2%2C866.6c1.3%2C0.7%2C2.8%2C0.8%2C4.1%2C0.1c5-2.3%2C17.8-9.6%2C27.7-26.4c1.1-1.8%2C0.7-4.2-0.9-5.6%20c-10.8-10.1-20.5-21.2-25.5-27c-1.8-2.2-5.1-2.2-7%2C0c-5.2%2C6-15.3%2C17.5-25.4%2C27c-1.6%2C1.5-2%2C3.8-0.9%2C5.7%20C374.6%2C855.4%2C388.2%2C863.8%2C393.2%2C866.6z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M384%2C872.8c-13.2-10.1-21.4-19.4-25.2-24.2c-1.4-1.8-4.1-1.6-5.4%2C0.2c-2.7%2C4-6.7%2C11-9.3%2C20.6%20c-0.9%2C3.4%2C0.1%2C7%2C2.6%2C9.4c5.5%2C5%2C12.2%2C9.4%2C17.1%2C12.3c3.8%2C2.2%2C8.5%2C1.4%2C11.4-1.9c2.5-2.9%2C5.8-6.8%2C9.4-11.6%20C385.8%2C876.1%2C385.5%2C874%2C384%2C872.8z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M397.8%2C881.5c-1.5-1.4-3.8-1.4-5.2%2C0c-3.2%2C3.1-8.6%2C8.9-12.6%2C15c-1.1%2C1.6-0.8%2C3.9%2C0.8%2C5%20c4.9%2C3.6%2C11.6%2C5.2%2C13.8%2C5.6c0.5%2C0.1%2C0.9%2C0.1%2C1.3%2C0c2.1-0.4%2C8.7-1.7%2C13.8-5.6c1.5-1.2%2C1.8-3.4%2C0.8-5%20C406.4%2C890.3%2C401%2C884.6%2C397.8%2C881.5z%22/%3E%20%3C/g%3E%20%3Cg%3E%20%3Cpath%20fill%3D%22%2300C0B5%22%20d%3D%22M348.8%2C888.4c-1-0.6-2.2%2C0.4-1.7%2C1.5c1.8%2C3.5%2C4.8%2C8.6%2C8.8%2C10.8c7.1%2C3.9%2C16.3%2C3.5%2C16.3-0.1%20C372.3%2C897.8%2C359.4%2C895.2%2C348.8%2C888.4z%22/%3E%20%3C/g%3E%20%3C/g%3E%20%3C/svg%3E";
const EVOLUTION_ICON = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAGXRFWHRTb2Z0d2FyZQBBZG9iZSBJbWFnZVJlYWR5ccllPAAAAyVpVFh0WE1MOmNvbS5hZG9iZS54bXAAAAAAADw/eHBhY2tldCBiZWdpbj0i77u/IiBpZD0iVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkIj8+IDx4OnhtcG1ldGEgeG1sbnM6eD0iYWRvYmU6bnM6bWV0YS8iIHg6eG1wdGs9IkFkb2JlIFhNUCBDb3JlIDYuMC1jMDA2IDc5LjE2NDc1MywgMjAyMS8wMi8xNS0xMTo1MjoxMyAgICAgICAgIj4gPHJkZjpSREYgeG1sbnM6cmRmPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5LzAyLzIyLXJkZi1zeW50YXgtbnMjIj4gPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9IiIgeG1sbnM6eG1wPSJodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvIiB4bWxuczp4bXBNTT0iaHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wL21tLyIgeG1sbnM6c3RSZWY9Imh0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC9zVHlwZS9SZXNvdXJjZVJlZiMiIHhtcDpDcmVhdG9yVG9vbD0iQWRvYmUgUGhvdG9zaG9wIDIyLjMgKE1hY2ludG9zaCkiIHhtcE1NOkluc3RhbmNlSUQ9InhtcC5paWQ6NDhBQjdFNzk5RkYzMTFFQjk4MDM4RTEzOUI1MzA1MUIiIHhtcE1NOkRvY3VtZW50SUQ9InhtcC5kaWQ6NDhBQjdFN0E5RkYzMTFFQjk4MDM4RTEzOUI1MzA1MUIiPiA8eG1wTU06RGVyaXZlZEZyb20gc3RSZWY6aW5zdGFuY2VJRD0ieG1wLmlpZDo0OEFCN0U3NzlGRjMxMUVCOTgwMzhFMTM5QjUzMDUxQiIgc3RSZWY6ZG9jdW1lbnRJRD0ieG1wLmRpZDo0OEFCN0U3ODlGRjMxMUVCOTgwMzhFMTM5QjUzMDUxQiIvPiA8L3JkZjpEZXNjcmlwdGlvbj4gPC9yZGY6UkRGPiA8L3g6eG1wbWV0YT4gPD94cGFja2V0IGVuZD0iciI/PpQe0zYAAAcLSURBVHjatFd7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";
const DREAMFIT_ICON = "data:image/png;base64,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";

export const PREVIEW_DOMAIN_ICONS: Record<string, string> = {
  "parkrevpass.com": REVPASS_ICON,
  "evolutionpgs.com": EVOLUTION_ICON,
  "dreamfitapp.com": DREAMFIT_ICON,
};

const person = (name: string, email: string, color: Person["color"]): Person => ({
  name,
  email,
  initials: name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2),
  color,
});

function at(daysAgo: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

let fileSeq = 0;
function file(filename: string, byteCount: number, extra: Partial<Attachment> = {}): Attachment {
  fileSeq += 1;
  return { id: `sp-f${fileSeq}`, filename, byteCount, kind: /\.(png|jpe?g)$/i.test(filename) ? "image" : "file", gmailAttachmentID: `ga-${fileSeq}`, ...extra };
}

function photo(a: string, b: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160"><rect width="120" height="160" fill="${a}"/><rect x="0" y="96" width="120" height="64" fill="${b}"/><rect x="18" y="40" width="34" height="56" fill="#ffffff" opacity=".55"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

type Msg = { from: string; to: string[]; body: string; at: string; files?: Attachment[] };

export function spacesPreviewSnapshot(): Bootstrap {
  const people: Record<string, Person> = {};
  for (const p of [
    person("Ryan Hagerty", ME, "green"),
    person("Carly Ruiz", "carly@evolutionpgs.com", "green"),
    person("Ashley Moore", "ashley@evolutionpgs.com", "purple"),
    person("Lorenzo Vitale", "lorenzo@evolutionpgs.com", "orange"),
    person("Joshua Lane", "joshua@parkrevpass.com", "pink"),
    person("Dana Price", "dana@parkrevpass.com", "green"),
    person("Marcus Hale", "marcus.hale.ops@gmail.com", "purple"),
    person("RevPASS Support", "support@parkrevpass.com", "orange"),
    person("Priya Raman", "priya@hiltonnashville.com", "blue"),
    person("Sam Whitaker", "swhitaker@whitakerlaw.com", "pink"),
    person("Ben Ortiz", "ben@ortizelectric.co", "cyan"),
    person("Hannah Cole", "hannah.cole@doubletree.com", "purple"),
    person("Dana Brooks", "dana@tradewindsresort.com", "green"),
    person("Kai Mendes", "kai@tradewindsresort.com", "blue"),
    person("Nina Park", "nina@parkengage.com", "purple"),
  ]) {
    people[p.email] = p;
  }
  const conversations: Conversation[] = [];
  const messages: Record<string, Message[]> = {};
  const add = (id: string, subject: string, list: Msg[], opts: { unread?: boolean; labels?: string[] } = {}) => {
    const last = list[list.length - 1];
    const participants = [...new Set(list.flatMap((m) => [m.from, ...m.to]))];
    conversations.push({
      id,
      accountID: ME,
      mailbox: "inbox",
      inboxTab: "primary",
      subject,
      participantEmails: participants,
      lastMessageAt: last.at,
      unread: opts.unread ?? false,
      localTitle: null,
      pinnedAt: null,
      gmailThreadID: `t-${id}`,
      userLabelIDs: opts.labels,
      preview: last.body.slice(0, 140),
      messageCount: list.length,
      attachmentCount: list.reduce((n, m) => n + (m.files?.length ?? 0), 0),
      lastFrom: last.from,
    });
    messages[id] = list.map((m, i) => ({
      id: `${id}-m${i + 1}`,
      conversationID: id,
      from: m.from,
      fromName: people[m.from]?.name,
      fromSelf: m.from === ME,
      sentAt: m.at,
      body: m.body,
      recipientEmails: m.to,
      attachments: (m.files ?? []).map((f) => ({ ...f, gmailMessageID: `g-${id}-m${i + 1}` })),
      gmailMessageID: `g-${id}-m${i + 1}`,
    }));
  };

  // EPGS: fees, revenue share and the DoubleTree installs.
  add("ep-fees", "Re: Fees & Revenue Share", [
    { from: ME, to: ["carly@evolutionpgs.com"], body: "Sending the draft schedule now.", at: at(1, 16, 10) },
    { from: "carly@evolutionpgs.com", to: [ME, "ashley@evolutionpgs.com", "swhitaker@whitakerlaw.com"], body: "Looping in Ashley for the signed schedule. The fee schedule v4 is attached for the record.", at: at(0, 9, 12), files: [file("RevPASS-Fee-Schedule-v4.pdf", 318_000)] },
  ], { unread: true });
  add("ep-model", "Rev-share model v4", [
    { from: ME, to: ["carly@evolutionpgs.com"], body: "Thanks for the time on Friday.", at: at(5, 10, 0) },
    { from: "carly@evolutionpgs.com", to: [ME], body: "Thanks for the call. Can you send the updated rev-share model (v4)?", at: at(4, 8, 30) },
  ]);
  add("ep-install", "DoubleTree Nashville install date", [
    { from: "lorenzo@evolutionpgs.com", to: [ME, "priya@hiltonnashville.com"], body: "Hotel ops wants a date this week. Could you confirm the DoubleTree Nashville install date?", at: at(2, 14, 5) },
  ]);
  add("ep-signed", "Signed portal fee schedule", [
    { from: ME, to: ["ashley@evolutionpgs.com"], body: "Can you countersign the portal fee schedule?", at: at(6, 9, 0) },
    { from: "ashley@evolutionpgs.com", to: [ME], body: "Yes. I'll send the signed portal fee schedule by Friday.", at: at(6, 11, 40) },
  ]);
  add("ep-walk", "DoubleTree Nashville: install walkthrough", [
    { from: "lorenzo@evolutionpgs.com", to: [ME, "ben@ortizelectric.co", "priya@hiltonnashville.com"], body: "Electrical room is open 8 to noon. Sending photos of the east entrance lanes now.", at: at(6, 16, 40), files: [
      file("Nashville-East-Entrance-1.jpg", 2_400_000, { dataURL: photo("#a9b8c6", "#59636b") }),
      file("Nashville-East-Entrance-2.jpg", 2_100_000, { dataURL: photo("#c9b79c", "#6b5f4f") }),
      file("Nashville-Lanes-Overhead.jpg", 3_200_000, { dataURL: photo("#9fb39b", "#4d5b4a") }),
      file("Electrical-Room.jpg", 1_800_000, { dataURL: photo("#b4aea6", "#3f3b37") }),
      file("Install-Checklist-Nashville.pdf", 220_000),
      file("Lane-Layout-v2.pdf", 640_000),
    ] },
  ]);
  add("ep-recap", "Recap: Fees & Revenue Share call", [
    { from: "executive-assistant@e.read.ai", to: [ME, "carly@evolutionpgs.com", "ashley@evolutionpgs.com", "lorenzo@evolutionpgs.com", "joshua@parkrevpass.com"], body: "v4 model (you) · signed fee schedule (Ashley) · Nashville install date (Lorenzo)", at: at(5, 11, 52) },
  ]);
  add("ep-gemini", "Notes: Fees & Revenue Share", [
    { from: "gemini-notes@google.com", to: [ME, "carly@evolutionpgs.com"], body: "Split stays 70/30 for year one; revisit after the New Bern pilot.", at: at(5, 11, 49) },
  ]);
  const meet = new Date();
  meet.setDate(meet.getDate() + 1);
  const month = meet.toLocaleDateString("en-US", { month: "short" });
  const wd = meet.toLocaleDateString("en-US", { weekday: "short" });
  add("ep-invite", `Invitation: EPGS weekly sync @ ${wd} ${month} ${meet.getDate()}, ${meet.getFullYear()} 2pm - 2:45pm (MST) (${ME})`, [
    { from: "carly@evolutionpgs.com", to: [ME, "ashley@evolutionpgs.com", "lorenzo@evolutionpgs.com", "joshua@parkrevpass.com"], body: "Agenda: fee schedule sign-off, Nashville install, New Bern pilot", at: at(1, 8, 0), files: [file("invite.ics", 1_200, { mimeType: "text/calendar" })] },
  ]);
  add("ep-pastmeet", "Invitation: Fees & Revenue Share @ " + new Date(Date.now() - 5 * 86_400_000).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }).replace(/,(?= \d{4})/, ",") + " 11am - 11:45am (MST)", [
    { from: "carly@evolutionpgs.com", to: [ME, "ashley@evolutionpgs.com", "lorenzo@evolutionpgs.com", "joshua@parkrevpass.com"], body: "Recap attached below from Read.ai", at: at(8, 9, 0), files: [file("invite.ics", 1_200, { mimeType: "text/calendar" })] },
  ]);
  add("ep-events", "RevPASS rates for event nights", [
    { from: "joshua@parkrevpass.com", to: [ME, "hannah.cole@doubletree.com"], body: "Event nights can go to $45 if validation still works for restaurant guests.", at: at(0, 7, 45), files: [file("Event-Night-Rates.xlsx", 64_000)] },
  ]);
  add("ep-deck", "New Bern pilot deck", [
    { from: "dana@parkrevpass.com", to: [ME, "carly@evolutionpgs.com"], body: "Deck for the New Bern pilot review is attached.", at: at(7, 15, 20), files: [file("New-Bern-Pilot.pptx", 4_800_000)] },
  ]);
  add("ep-model-x", "EPGS revenue share model", [
    { from: ME, to: ["carly@evolutionpgs.com", "ashley@evolutionpgs.com"], body: "Model v3 attached for review before Friday.", at: at(9, 13, 0), files: [file("EPGS-Revenue-Share-Model-v3.xlsx", 96_000)] },
  ]);
  add("ep-ops", "Weekend ops coverage", [
    { from: "marcus.hale.ops@gmail.com", to: [ME], body: "I can cover Saturday at the Nashville garage.", at: at(11, 18, 0) },
  ]);
  add("ep-support", "RevPASS portal access", [
    { from: "support@parkrevpass.com", to: [ME], body: "Your portal access for the EPGS org is set up.", at: at(18, 10, 0) },
  ]);
  add("ep-coi", "Insurance COI", [
    { from: "ashley@evolutionpgs.com", to: [ME], body: "Updated certificate of insurance attached.", at: at(24, 12, 0), files: [file("EPGS-COI-2027.pdf", 410_000)] },
  ]);
  for (let i = 0; i < 6; i += 1) {
    add(`ep-noreply-${i}`, `Daily occupancy report #${310 + i}`, [
      { from: "noreply@evolutionpgs.com", to: [ME], body: "Your daily occupancy report is ready.", at: at(i + 1, 6, 0) },
    ]);
  }
  add("ep-billing", "Invoice EPGS-2211", [{ from: "billing@evolutionpgs.com", to: [ME], body: "Invoice attached.", at: at(3, 6, 30) }]);

  // Tradewinds Resort: a brand-new Space, building.
  add("tw-1", "Q1 valet staffing for the spring season", [
    { from: "dana@tradewindsresort.com", to: [ME], body: "We need two more ramp captains on weekends from March. Can Evolution cover it?", at: at(0, 8, 41), files: [file("Spring-Staffing.xlsx", 44_000)] },
  ]);
  add("tw-2", "Site survey follow-up", [
    { from: "kai@tradewindsresort.com", to: [ME, "dana@tradewindsresort.com"], body: "Attached the revised lot map with the new self-park entrance on the north side.", at: at(1, 15, 0), files: [file("Lot-Map-rev2.pdf", 820_000), file("North-Entrance.jpg", 1_400_000, { dataURL: photo("#b8c7b0", "#5a6b52") })] },
  ]);
  add("tw-3", "Re: Event night rates for the ballroom", [
    { from: "dana@tradewindsresort.com", to: [ME], body: "Event nights can go to $45 if validation still works for restaurant guests.", at: at(2, 11, 0), files: [file("Event-Rates.pdf", 120_000)] },
  ]);

  // ParkEngage: two unread.
  add("pe-1", "Integration timeline", [{ from: "nina@parkengage.com", to: [ME], body: "Can we lock the integration timeline this week?", at: at(0, 10, 0) }], { unread: true });
  add("pe-2", "API keys for staging", [{ from: "nina@parkengage.com", to: [ME], body: "Staging keys are ready.", at: at(1, 9, 0) }], { unread: true });

  conversations.sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
  return {
    uiPreview: true,
    oauthConfigured: true,
    scheduleConfigured: false,
    electron: true,
    google: { email: ME, displayName: "Ryan Hagerty" },
    signingIn: false,
    authError: null,
    syncFraction: 1,
    syncLabel: "",
    firstSync: false,
    accountUnread: null,
    labelCounts: null,
    account: { email: ME, displayName: "Ryan Hagerty", color: "green" },
    people,
    conversations,
    messages,
    gmailLabels: [{ id: "Label_epgs", name: "Clients/EPGS", type: "user" }],
    seq: 1,
  };
}

function space(id: string, name: string, extra: Partial<Space>): Space {
  const now = Date.now();
  return {
    id,
    name,
    description: "",
    thumb: { kind: "monogram" },
    rules: { domains: [], emails: [], exclusions: [], keywordRules: [] },
    muted: [],
    pins: [],
    closedLoops: [],
    note: "",
    offlineAttachments: false,
    createdAt: now - 40 * 86_400_000,
    updatedAt: now - 86_400_000,
    backfill: { ...emptyBackfill(), status: "done", finishedAt: now - 3 * 3_600_000, localMs: 380 },
    ...extra,
  };
}

export const PREVIEW_SPACE_IDS = {
  epgs: "6f1c2a7e-0b1d-4c3e-9a51-3e0f6a2b7c10",
  tradewinds: "0d2b9a14-5e6f-4a7b-8c9d-1e2f3a4b5c6d",
};

export function previewSpaces(): Space[] {
  const now = Date.now();
  return [
    space(PREVIEW_SPACE_IDS.tradewinds, "Tradewinds Resort", {
      thumb: { kind: "monogram", color: "green" },
      rules: { domains: ["tradewindsresort.com"], emails: [], exclusions: [], keywordRules: [] },
      createdAt: now - 60_000,
      updatedAt: now - 60_000,
      backfill: { status: "history", coveredKey: [], cursors: { "{from:@tradewindsresort.com to:@tradewindsresort.com cc:@tradewindsresort.com}": "page-6" }, historyFound: 142, localMs: 400, localFound: 23, startedAt: now - 60_000 },
    }),
    space(PREVIEW_SPACE_IDS.epgs, "EPGS", {
      description: "Evolution Parking & Guest Services and RevPASS. Fees, revenue share and the DoubleTree installs.",
      thumb: { kind: "domain", domain: "parkrevpass.com" },
      rules: {
        domains: ["evolutionpgs.com", "parkrevpass.com"],
        emails: ["marcus.hale.ops@gmail.com"],
        exclusions: ["noreply@evolutionpgs.com", "billing@evolutionpgs.com"],
        keywordRules: [
          { kind: "label", value: "Clients/EPGS" },
          { kind: "subject", value: "RevPASS" },
        ],
      },
      pins: [
        { kind: "thread", id: "ep-fees" },
        { kind: "file", id: "revpass-fee-schedule-v4.pdf|318000", name: "RevPASS-Fee-Schedule-v4.pdf" },
        { kind: "thread", id: "ep-walk" },
      ],
      note: "Carly owns fees, Lorenzo runs both DoubleTree installs. Push for 70/30 before Thursday’s sync.",
      noteEditedAt: now - 86_400_000,
    }),
    space("9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", "ParkEngage", { thumb: { kind: "monogram", color: "purple" }, rules: { domains: ["parkengage.com"], emails: [], exclusions: [], keywordRules: [] } }),
    space("1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "DreamFit", { thumb: { kind: "domain", domain: "dreamfitapp.com" }, rules: { domains: ["dreamfitapp.com"], emails: [], exclusions: [], keywordRules: [] } }),
    space("2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f", "House Utilities", { thumb: { kind: "monogram", color: "orange" }, rules: { domains: [], emails: ["andersons.rentals@gmail.com"], exclusions: [], keywordRules: [] } }),
    space("3d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a", "Board Prep", { thumb: { kind: "monogram", color: "pink" }, rules: { domains: [], emails: [], exclusions: [], keywordRules: [{ kind: "subject", value: "board" }] } }),
  ];
}

export function previewSelection(mode: string): { selectedId: string; tab: SpaceTab; configuring: boolean } {
  if (mode === "building") return { selectedId: PREVIEW_SPACE_IDS.tradewinds, tab: "overview", configuring: false };
  if (mode.startsWith("shared-")) {
    const configuring = mode === "shared-configure" || mode === "shared-storage" || mode === "shared-leave" || mode === "shared-last";
    const tab: SpaceTab = configuring
      ? "configure"
      : mode === "shared-threads" || mode === "shared-reader" || mode === "shared-add" || mode === "shared-exclude"
        ? "threads"
        : "overview";
    return { selectedId: PREVIEW_SPACE_IDS.epgs, tab, configuring };
  }
  const configuring = mode === "configure";
  const tab: SpaceTab =
    mode === "configure" || mode === "threads" || mode === "timeline" || mode === "files" || mode === "people" ? mode : "overview";
  return { selectedId: PREVIEW_SPACE_IDS.epgs, tab, configuring };
}
