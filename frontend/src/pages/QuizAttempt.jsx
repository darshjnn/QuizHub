import React, { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
    FiChevronsLeft,
    FiChevronsRight,
    FiClock,
    FiGrid,
    FiX,
} from "react-icons/fi";
import { MdOutlineZoomOutMap, MdZoomInMap } from "react-icons/md";
import {
    UNSAFE_NavigationContext,
    useNavigate,
    useParams,
} from "react-router-dom";
import { useAttemptsAPI } from "../api/attempts.js";
import { useQuizzesAPI } from "../api/quizzes.js";
import QuestionCard from "../components/QuestionCard.jsx";

function useBlocker(blocker, when = true) {
    const { navigator } = React.useContext(UNSAFE_NavigationContext);

    React.useEffect(() => {
        if (!when) return;

        const push = navigator.push;
        const replace = navigator.replace;

        navigator.push = (...args) => {
            if (blocker()) {
                push(...args);
            }
        };

        navigator.replace = (...args) => {
            if (blocker()) {
                replace(...args);
            }
        };

        return () => {
            navigator.push = push;
            navigator.replace = replace;
        };
    }, [navigator, blocker, when]);
}

const QuizAttempt = () => {
    const { id } = useParams();
    const navigate = useNavigate();

    // APIs
    const { getQuizById } = useQuizzesAPI();
    const { submitAttempt } = useAttemptsAPI();

    // State
    const [quiz, setQuiz] = useState(null);
    const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
    const [answers, setAnswers] = useState({});
    const [marks, setMarks] = useState({});
    const [visited, setVisited] = useState({});
    const [timeLeft, setTimeLeft] = useState(null);
    const [loading, setLoading] = useState(true);
    const [draftAnswers, setDraftAnswers] = useState({});

    // Sidebar state: mobile drawer and desktop collapse
    const [isDrawerOpen, setIsDrawerOpen] = useState(false); // mobile/tablet overlay drawer
    const [isSideOpen, setIsSideOpen] = useState(true); // md+ inline sidebar collapse

    const drawerButtonRef = useRef(null);
    const drawerPanelRef = useRef(null);

    const [isAutoSubmitting, setIsAutoSubmitting] = useState(false);

    // Fetch quiz
    useEffect(() => {
        fetchQuiz();
    }, [id]);

    const fetchQuiz = async () => {
        try {
            setLoading(true);
            const res = await getQuizById(id);
            let normalizedQuestions = res.questions.map((q) => {
                const opts = {};
                ["A", "B", "C", "D"].forEach((key, i) => {
                    opts[key] = q.options[i]?.text || "";
                });
                return { ...q, options: opts };
            });

            // Shuffle questions only if exam mode and shuffleQuestions is true
            if (res.mode === "exam" && res.settings?.shuffleQuestions) {
                normalizedQuestions = normalizedQuestions.sort(
                    () => Math.random() - 0.5
                );
            }

            setQuiz({ ...res, questions: normalizedQuestions });

            if (res.settings?.timerPerQuizSec) {
                // Preserve timer if already started
                const savedStartTime = localStorage.getItem(
                    `quiz_${id}_startTime`
                );
                let startTime;
                if (savedStartTime) {
                    startTime = parseInt(savedStartTime);
                } else {
                    startTime = Date.now();
                    localStorage.setItem(`quiz_${id}_startTime`, startTime);
                }

                const totalTime = res.settings.timerPerQuizSec * 1000;
                const elapsed = Date.now() - startTime;
                const remaining = Math.max(
                    Math.floor((totalTime - elapsed) / 1000),
                    0
                );
                setTimeLeft(remaining);
            }

            // if (res.settings?.timerPerQuizSec)
            //     setTimeLeft(res.settings.timerPerQuizSec);
        } catch (err) {
            toast.error("Failed to load quiz");
            navigate("/dashboard");
        } finally {
            setLoading(false);
        }
    };

    // Global timer fix (doesn't pause on tab change)
    useEffect(() => {
        if (timeLeft === null) return;
        const interval = setInterval(() => {
            const savedStartTime = parseInt(
                localStorage.getItem(`quiz_${id}_startTime`)
            );
            const totalTime = quiz.settings.timerPerQuizSec * 1000;
            const elapsed = Date.now() - savedStartTime;
            const remaining = Math.max(
                Math.floor((totalTime - elapsed) / 1000),
                0
            );
            setTimeLeft(remaining);
            if (remaining <= 0) {
                clearInterval(interval);
                handleSubmitAuto();
            }
        }, 1000);

        return () => clearInterval(interval);
    }, [timeLeft, quiz, id]);

    // Accessibility: close drawer with Escape, focus handling
    useEffect(() => {
        const onKeyDown = (e) => {
            if (e.key === "Escape" && isDrawerOpen) {
                setIsDrawerOpen(false);
                drawerButtonRef.current?.focus?.();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [isDrawerOpen]);

    const handleAnswerSelect = (ans) => {
        const questionId = quiz.questions[currentQuestionIndex]._id; // question _id instead of index
        setDraftAnswers((prev) => ({
            ...prev,
            [questionId]: {
                key: ans,
                optionId:
                    quiz.questions[currentQuestionIndex].optionsList?.[ans]
                        ?._id || ans,
            },
        }));

        setVisited((v) => ({ ...v, [questionId]: true }));
    };

    // Warn before leaving / refreshing
    useEffect(() => {
        const handleBeforeUnload = (e) => {
            e.preventDefault();
            e.returnValue =
                "Are you sure? Your quiz will be submitted if you leave!";
        };

        window.addEventListener("beforeunload", handleBeforeUnload);

        return () => {
            window.removeEventListener("beforeunload", handleBeforeUnload);
        };
    }, []);

    useBlocker(() => {
        if (isAutoSubmitting) {
            return true; // allow navigation if auto-submitting
        }
        const confirmLeave = window.confirm(
            "Are you sure? Leaving will submit your quiz."
        );
        if (confirmLeave) {
            handleSubmit();
        }
        return confirmLeave; // allow if true
    });
    // Block navigation away from QuizAttempt
    useEffect(() => {}, []);

    const handleSaveAndNext = () => {
        const questionId = quiz.questions[currentQuestionIndex]._id;
        const draft = draftAnswers[questionId];
        if (!draft) return;

        // ✅ Save selected answer properly
        setAnswers((prev) => ({
            ...prev,
            [questionId]: draft.optionId, // store the optionId
        }));

        // ✅ Update marks to "answered"
        setMarks((m) => ({
            ...m,
            [questionId]: "answered",
        }));

        // ✅ Mark question as visited
        setVisited((v) => ({ ...v, [questionId]: true }));

        // ✅ Move to next question
        if (currentQuestionIndex < quiz.questions.length - 1) {
            setCurrentQuestionIndex((i) => i + 1);
        }
    };

    const handleClear = () => {
        const questionId = quiz.questions[currentQuestionIndex]._id;
        setDraftAnswers((prev) => {
            const copy = { ...prev };
            delete copy[questionId];
            return copy;
        });
        setAnswers((prev) => {
            const copy = { ...prev };
            delete copy[questionId];
            return copy;
        });
        setVisited((v) => ({ ...v, [questionId]: true }));
        setMarks((m) => {
            const copy = { ...m };
            delete copy[questionId];
            return copy;
        });
    };

    const handleSaveMarkReview = () => {
        const questionId = quiz.questions[currentQuestionIndex]._id;
        const draft = draftAnswers[questionId];
        if (!draft) return;
        setAnswers((prev) => ({ ...prev, [questionId]: draft.optionId }));

        setMarks((m) => ({
            ...m,
            [questionId]: "answeredAndMarkForReview",
        }));

        if (currentQuestionIndex < quiz.questions.length - 1)
            setCurrentQuestionIndex((i) => i + 1);
    };

    const handleMarkForReview = () => {
        const questionId = quiz.questions[currentQuestionIndex]._id;
        setMarks((m) => ({ ...m, [questionId]: "marked" }));
        if (currentQuestionIndex < quiz.questions.length - 1)
            setCurrentQuestionIndex((i) => i + 1);
    };

    const handlePrev = () => {
        const questionId = quiz.questions[currentQuestionIndex]._id;
        setVisited((v) => ({ ...v, [questionId]: true }));
        if (currentQuestionIndex > 0) setCurrentQuestionIndex((i) => i - 1);
    };

    const handleNext = () => {
        const questionId = quiz.questions[currentQuestionIndex]._id;
        if (currentQuestionIndex < quiz.questions.length - 1)
            setVisited((v) => ({ ...v, [questionId]: true }));
        setCurrentQuestionIndex((i) =>
            Math.min(i + 1, quiz.questions.length - 1)
        );
    };

    const handleJump = (i) => {
        setCurrentQuestionIndex(i);
        const questionId = quiz.questions[i]._id;
        setVisited((v) => ({ ...v, [questionId]: true }));
    };

    const handleSubmitAuto = () => {
        setIsAutoSubmitting(true); // disable blockers
        toast("Time’s up! Auto submitting...");
        handleSubmit();
    };

    const handleSubmit = async () => {
        try {
            const attemptData = {
                quizId: id,
                answers: Object.keys(answers).map((questionId) => ({
                    questionId, // send questionId instead of index
                    selectedOptionId: answers[questionId],
                })),
            };

            const res = await submitAttempt(attemptData);
            toast.success("Submitted!");
            localStorage.removeItem(`quiz_${id}_startTime`);
            navigate(`/attempt-result/${res.attempt._id}`);
        } catch (err) {
            toast.error("Submit failed!");
            setIsAutoSubmitting(false); // re-enable blocker if failed
        }
    };

    const formatTime = (s) => {
        const m = Math.floor(s / 60);
        const sec = (s % 60).toString().padStart(2, "0");
        return `${m}:${sec}`;
    };

    const stats = useMemo(() => {
        if (!quiz)
            return {
                totalQ: 0,
                answeredCount: 0,
                markedCount: 0,
                answeredAndMarkedCount: 0,
                visitedCount: 0,
                notVisitedCount: 0,
                notAnsweredCount: 0,
            };
        const totalQ = quiz.questions.length;

        const answeredCount = Object.values(marks).filter(
            (m) => m === "answered"
        ).length;
        const markedCount = Object.values(marks).filter(
            (m) => m === "marked"
        ).length;
        const answeredAndMarkedCount = Object.values(marks).filter(
            (m) => m === "answeredAndMarkForReview"
        ).length;

        const visitedCount = Object.keys(visited).length;
        const notVisitedCount = totalQ - visitedCount;

        const notAnsweredCount =
            totalQ -
            (answeredCount + answeredAndMarkedCount) -
            markedCount -
            notVisitedCount;

        return {
            totalQ,
            answeredCount,
            markedCount,
            answeredAndMarkedCount,

            visitedCount,
            notVisitedCount,
            notAnsweredCount,
        };
    }, [quiz, answers, marks, visited]);

    if (loading) return <div className="text-center p-20">Loading...</div>;
    if (!quiz) return <div className="text-center p-20">Quiz not found</div>;

    const q = quiz.questions[currentQuestionIndex];

    // Palette Button color logic shared
    const paletteButtonColor = (i) => {
        const id = quiz.questions[i]._id;
        const markStatus = marks[id];
        const isVis = visited[id];
        switch (markStatus) {
            case "answeredAndMarkForReview":
                return "bg-purple-600 text-white relative";
            case "answered":
                return "bg-green-600 text-white";
            case "marked":
                return "bg-purple-600 text-white";
            default:
                return isVis
                    ? "bg-red-600 text-white"
                    : "bg-gray-300 text-gray-800";
        }
    };

    const questionId = q._id;

    return (
        <div className="relative flex h-screen w-full overflow-hidden">
            {/* Main area */}
            <div
                className={
                    // Desktop: keep space for side when open; md: smooth width; mobile: full width
                    `flex flex-col h-full transition-[margin,width] duration-300 ease-out
           w-full md:w-full lg:${isSideOpen ? "w-[78%]" : "w-full"}`
                }
            >
                {/* Top bar */}
                <div className="flex items-center justify-between border-b px-3 sm:px-4 py-2 sm:py-3">
                    <div className="flex items-center gap-2">
                        {/* Mobile: palette toggle */}
                        <button
                            ref={drawerButtonRef}
                            onClick={() => setIsDrawerOpen(true)}
                            className="md:hidden inline-flex items-center gap-1 rounded border px-3 py-2 bg-gray-100 hover:bg-gray-200 active:scale-[0.99] transition"
                            aria-controls="question-palette-drawer"
                            aria-expanded={isDrawerOpen}
                            aria-label="Open question palette"
                        >
                            <FiGrid className="text-base" />
                            <span className="text-sm">Palette</span>
                        </button>
                        <span className="font-semibold text-base sm:text-lg">
                            Question {currentQuestionIndex + 1} /{" "}
                            {quiz.questions.length}
                        </span>
                    </div>

                    <div className="flex justify-center items-center gap-[15px]">
                        <span
                            className={`font-bold tabular-nums ${
                                timeLeft < 300 ? "text-red-600" : ""
                            }`}
                            aria-live="polite"
                        >
                            <FiClock className="inline mr-1 align-[-2px]" />
                            {formatTime(timeLeft)}
                        </span>
                        <button
                            onClick={() => {
                                if (!document.fullscreenElement) {
                                    document.documentElement.requestFullscreen();
                                } else {
                                    document.exitFullscreen();
                                }
                            }}
                            className="px-3 py-1 border rounded bg-gray-100 hover:bg-gray-200"
                        >
                            {!document.fullscreenElement ? (
                                <MdOutlineZoomOutMap className="h-7 w-7 bg-white" />
                            ) : (
                                <MdZoomInMap className="h-7 w-7 bg-white" />
                            )}
                        </button>
                    </div>
                </div>

                {/* Question content scroll area */}
                <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 sm:py-4 sm:mb-4">
                    <QuestionCard
                        question={q}
                        questionIndex={currentQuestionIndex}
                        selectedAnswer={draftAnswers[questionId] ?? null}
                        onAnswerSelect={handleAnswerSelect}
                    />
                </div>

                {/* Bottom actions: mobile sticky bar, md+ inline toolbar */}
                <div
                    className="
            border-t
            md:static md:bottom-auto md:left-auto md:right-auto
            md:bg-transparent
            md:px-4 md:py-3
            fixed left-0 right-0 bg-white/95 backdrop-blur
            px-3 py-2
            
          "
                >
                    <div className="flex flex-wrap items-center justify-between gap-2  md:mt-[-110px]">
                        <button
                            onClick={handlePrev}
                            disabled={currentQuestionIndex === 0}
                            className="px-3 sm:px-4 py-2 border rounded disabled:opacity-50 hover:bg-gray-50 transition"
                        >
                            <FiChevronsLeft className="inline mr-1" /> Previous
                        </button>

                        <div className="flex items-center gap-2">
                            <button
                                onClick={handleClear}
                                className="px-3 sm:px-4 py-2 border rounded bg-gray-100 hover:bg-gray-200 transition"
                            >
                                Clear
                            </button>
                            <button
                                onClick={handleSaveMarkReview}
                                className="px-3 sm:px-4 py-2 border rounded bg-purple-100 text-purple-800 hover:bg-purple-200 transition"
                            >
                                Save & Mark for Review
                            </button>
                            <button
                                onClick={handleMarkForReview}
                                className="px-3 sm:px-4 py-2 border rounded bg-purple-200 text-purple-900 hover:bg-purple-300 transition"
                            >
                                Mark for Review & Next
                            </button>
                            <button
                                onClick={handleSaveAndNext}
                                disabled={!draftAnswers[questionId]}
                                className="px-3 sm:px-4 py-2 border rounded bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 transition"
                            >
                                {currentQuestionIndex ===
                                quiz.questions.length - 1
                                    ? "Save"
                                    : `Save & Next`}
                                {/* <FiChevronRight className="inline ml-1" /> */}
                            </button>
                            {currentQuestionIndex ===
                                quiz.questions.length - 1 && (
                                <button
                                    onClick={handleSubmit}
                                    className="px-3 sm:px-4 py-2 border rounded bg-blue-600 text-white hover:bg-blue-700 transition"
                                >
                                    Submit
                                </button>
                            )}
                        </div>

                        <button
                            onClick={handleNext}
                            disabled={
                                currentQuestionIndex ===
                                quiz.questions.length - 1
                            }
                            className="px-3 sm:px-4 py-2 border rounded disabled:opacity-50 hover:bg-gray-50 transition"
                        >
                            Next <FiChevronsRight className="inline mr-1" />
                        </button>
                    </div>
                </div>
            </div>

            {/* Right palette: md+ inline sidebar */}
            {/* Side Palette Panel */}
            <div
                className={`
    fixed md:static top-0 right-0 h-[500px] bg-white shadow-xl border-l
    transform transition-transform duration-300 ease-in-out
    ${isSideOpen ? "translate-x-0" : "translate-x-full"}
    md:translate-x-0
    ${
        isSideOpen
            ? "sm:w-0 xs:w-0 w-74 md:w-[28%] lg:w-[32%] xl:w-[27%]"
            : "w-0 md:w-0 sm:w-0 xs:w-0"
    }
    flex flex-col
    z-50
  `}
                aria-hidden={!isSideOpen}
            >
                {/* Header */}
                <div className="flex items-center justify-between p-4 border-b bg-gray-50">
                    <span className="font-semibold text-gray-800">
                        Questions
                    </span>
                    <button
                        onClick={() => setIsSideOpen(false)}
                        className="text-gray-500 hover:text-black rounded p-1 transition"
                        aria-label="Collapse questions panel"
                        title="Collapse"
                    >
                        &gt;
                    </button>
                </div>

                {/* Legend */}
                <div className="flex flex-wrap gap-4 m-2 w-full sm:w-[400px]">
                    {/* Not Visited (Square) */}
                    <div className="flex items-center gap-2">
                        <div className="w-10 h-10 flex items-center justify-center border bg-gray-200 text-black rounded">
                            {stats.notVisitedCount}
                        </div>
                        <span>Not Visited</span>
                    </div>

                    {/* Not Answered (Triangle) */}
                    <div className="flex items-center gap-2">
                        <div className="w-0 h-0 border-l-[20px] border-r-[20px] border-b-[35px] border-l-transparent border-r-transparent border-b-orange-600 relative">
                            <span className="absolute -bottom-7 left-1/2 -translate-x-1/2 text-white text-sm font-bold">
                                {stats.notAnsweredCount}
                            </span>
                        </div>
                        <span>Not Answered</span>
                    </div>

                    {/* Answered (Square green) */}
                    <div className="flex items-center gap-2">
                        <div className="w-10 h-10 flex items-center justify-center bg-green-600 text-white rounded">
                            {stats.answeredCount}
                        </div>
                        <span>Answered</span>
                    </div>

                    {/* Marked for Review (Circle purple) */}
                    <div className="flex items-center gap-2">
                        <div className="w-10 h-10 flex items-center justify-center bg-purple-600 text-white rounded-full">
                            {stats.markedCount}
                        </div>
                        <span>Marked for Review</span>
                    </div>

                    {/* Answered & Marked for Review (Circle + tick icon / mini square) */}
                    <div className="flex items-center gap-2">
                        <div className="relative w-10 h-10 flex items-center justify-center bg-purple-600 text-white rounded-full">
                            {stats.answeredAndMarkedCount}
                            {/* Green dot at bottom-right */}
                            <span className="absolute bottom-0 right-0 w-4 h-4 bg-green-500 rounded-full border-2 border-purple-600"></span>
                        </div>
                        <span>Answered & Marked for Review</span>
                    </div>
                </div>
                <hr className="mx-[5%]" />
                {/* Palette grid */}
                <div className="p-4 overflow-y-auto flex-1">
                    <div className="flex flex-wrap gap-[12px]">
                        {quiz.questions.map((_, i) => (
                            <button
                                key={i}
                                onClick={() => handleJump(i)}
                                className={`
          w-12 h-12 flex items-center justify-center rounded-full text-sm font-semibold shadow
          ${currentQuestionIndex === i ? "ring-2 ring-black" : ""}
          ${paletteButtonColor(i)}
        `}
                                aria-label={`Question ${i + 1}`}
                            >
                                {i + 1}
                                {/* Add green dot for answeredAndMarkForReview */}
                                {marks[quiz.questions[i]._id] ===
                                    "answeredAndMarkForReview" && (
                                    <span className="absolute bottom-0 right-0 w-4 h-4 bg-green-500 rounded-full border-2 border-purple-600"></span>
                                )}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* Inline collapsed toggle button for md+ when closed */}
            {!isSideOpen && (
                <button
                    onClick={() => setIsSideOpen(true)}
                    className="hidden md:block absolute right-0 top-1/2 -translate-y-1/2 bg-gray-100 hover:bg-gray-200 px-2 py-1 rounded-l shadow transition"
                    aria-label="Expand questions panel"
                    title="Expand"
                >
                    &lt;
                </button>
            )}

            {/* Mobile/Tablet Drawer: slide-in left with overlay (md:hidden) */}
            <div
                id="question-palette-drawer"
                role="dialog"
                aria-modal="true"
                aria-labelledby="drawer-title"
                className={`
          md:hidden fixed inset-0 z-50 ${
              isDrawerOpen ? "" : "pointer-events-none"
          }
        `}
            >
                {/* Overlay */}
                <div
                    onClick={() => setIsDrawerOpen(false)}
                    className={`
            absolute inset-0 bg-black/40 transition-opacity duration-300 ease-out
            ${isDrawerOpen ? "opacity-100" : "opacity-0"}
          `}
                />

                {/* Panel small*/}
                <div
                    ref={drawerPanelRef}
                    className={`
            absolute left-0 top-0 h-full w-[85%] max-w-[400px] bg-white shadow-2xl border-r
            transition-transform duration-300 ease-out
            ${isDrawerOpen ? "translate-x-0" : "-translate-x-full"}
            flex flex-col
          `}
                >
                    <div className="flex items-center justify-between p-3 border-b">
                        <span id="drawer-title" className="font-semibold">
                            Questions
                        </span>
                        <button
                            onClick={() => setIsDrawerOpen(false)}
                            className="p-2 rounded hover:bg-gray-100 active:scale-95 transition"
                            aria-label="Close question palette"
                        >
                            <FiX className="text-xl" />
                        </button>
                    </div>

                    {/* Legend */}
                    <div className="flex flex-wrap gap-4 m-[10px]">
                        {/* Not Visited (Square) */}
                        <div className="flex items-center gap-2">
                            <div className="w-10 h-10 flex items-center justify-center border bg-gray-200 text-black rounded">
                                {stats.notVisitedCount}
                            </div>
                            <span>Not Visited</span>
                        </div>

                        {/* Not Answered (Triangle) */}
                        <div className="flex items-center gap-2">
                            <div className="w-0 h-0 border-l-[20px] border-r-[20px] border-b-[35px] border-l-transparent border-r-transparent border-b-orange-600 relative">
                                <span className="absolute -bottom-7 left-1/2 -translate-x-1/2 text-white text-sm font-bold">
                                    {stats.notAnsweredCount}
                                </span>
                            </div>
                            <span>Not Answered</span>
                        </div>

                        {/* Answered (Square green) */}
                        <div className="flex items-center gap-2">
                            <div className="w-10 h-10 flex items-center justify-center bg-green-600 text-white rounded">
                                {stats.answeredCount}
                            </div>
                            <span>Answered</span>
                        </div>

                        {/* Marked for Review (Circle purple) */}
                        <div className="flex items-center gap-2">
                            <div className="w-10 h-10 flex items-center justify-center bg-purple-600 text-white rounded-full">
                                {stats.markedCount}
                            </div>
                            <span>Marked for Review</span>
                        </div>

                        {/* Answered & Marked for Review (Circle + tick icon / mini square) */}
                        <div className="flex items-center gap-2">
                            <div className="relative w-10 h-10 flex items-center justify-center bg-purple-600 text-white rounded-full">
                                {stats.answeredAndMarkedCount}
                                {/* Green dot at bottom-right */}
                                <span className="absolute bottom-0 right-0 w-4 h-4 bg-green-500 rounded-full border-2 border-purple-600"></span>
                            </div>
                            <span>Answered & Marked for Review</span>
                        </div>
                    </div>
                    <hr />
                    {/* Palette grid */}
                    <div className="p-4 overflow-y-auto flex-1">
                        <div className="flex flex-wrap gap-[12px]">
                            {quiz.questions.map((_, i) => (
                                <button
                                    key={i}
                                    onClick={() => handleJump(i)}
                                    className={`
          w-12 h-12 flex items-center justify-center rounded-full text-sm font-semibold shadow
          ${currentQuestionIndex === i ? "ring-2 ring-black" : ""}
          ${paletteButtonColor(i)}
        `}
                                    aria-label={`Question ${i + 1}`}
                                >
                                    {i + 1}
                                    {/* Add green dot for answeredAndMarkForReview */}
                                    {marks[i] ===
                                        "answeredAndMarkForReview" && (
                                        <span className="absolute bottom-0 right-0 w-4 h-4 bg-green-500 rounded-full border-2 border-purple-600"></span>
                                    )}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default QuizAttempt;
