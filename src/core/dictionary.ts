/** Built-in wording of every prompt, in the language of the agent that reads it. */
import type { Locale } from "./languages.ts";

export interface Dictionary {
	readonly taskHeader: string;
	readonly outputHeader: string;
	readonly clarificationHeader: string;
	readonly userQueryHeader: string;
	readonly critiqueHeader: string;
	readonly criticTask: string;
	readonly formulateTask: string;
	readonly formulateNext: string;
	readonly handoffInstruction: string;
	readonly completionInstruction: string;
	readonly clarityInstruction: string;
	readonly actorLanguageInstruction: string;
	readonly criticRespondInLanguage: string;
	readonly criticActorFacingLanguage: string;
	readonly criticMixedLanguage: string;
	readonly emptyOutputPlaceholder: string;
	readonly taskFinishedNote: string;
	readonly reviewCheckpointQuestion: string;
}

export const DICTIONARY: Readonly<Record<Locale, Dictionary>> = {
	en: {
		taskHeader: "# Task other agent is doing",
		outputHeader: "# Its output",
		clarificationHeader: "# User clarification",
		userQueryHeader: "# User query",
		critiqueHeader: "# Agent critique",
		criticTask:
			"You are in the same working dir. Verify implementation correctness. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"You are in the same working dir. Formulate the task for the other coding agent from this query (afterwards verify its output), or call finish_task if nothing needs to be done. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"Formulate the task for the other coding agent from this query, or call finish_task if nothing needs to be done.",
		handoffInstruction:
			"Use submit_followup for the other agent's next instruction; put optional review notes in review.",
		completionInstruction:
			"When the task is finished, call finish_task with a short completion message in summary.",
		clarityInstruction: "Keep it clear, but simplify as possible.",
		actorLanguageInstruction: "Respond in English.",
		criticRespondInLanguage: "Use English as your working language and write review in English.",
		criticActorFacingLanguage: "Write prompt for the other agent in {{language}}.",
		criticMixedLanguage:
			"Use English as your working language and write review in English, but write prompt for the other agent in {{language}}.",
		emptyOutputPlaceholder: "(no assistant text output)",
		taskFinishedNote: "Task finished.",
		reviewCheckpointQuestion: "Anything to add before the Critic reviews?",
	},
	ru: {
		taskHeader: "# Задача другого агента",
		outputHeader: "# Его вывод",
		clarificationHeader: "# Уточнение пользователя",
		userQueryHeader: "# Запрос пользователя",
		critiqueHeader: "# Критика агента",
		criticTask:
			"Ты в той же рабочей директории. Проверь корректность реализации. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"Ты в той же рабочей директории. Сформулируй задачу для другого агента по этому запросу (затем проверяй его вывод), или вызови finish_task, если ничего делать не нужно. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"Сформулируй задачу для другого агента по этому запросу, или вызови finish_task, если ничего делать не нужно.",
		handoffInstruction:
			"Используй submit_followup для следующей инструкции другому агенту; необязательные заметки ревью передавай в review.",
		completionInstruction:
			"Когда задача завершена, вызови finish_task с коротким сообщением о завершении в summary.",
		clarityInstruction: "Пиши ясно, но максимально просто.",
		actorLanguageInstruction: "Отвечай на русском языке.",
		criticRespondInLanguage: "Используй русский язык как рабочий и пиши review на русском языке.",
		criticActorFacingLanguage: "Поле prompt для другого агента пиши на языке: {{language}}.",
		criticMixedLanguage:
			"Используй русский язык как рабочий и для review, но prompt для другого агента пиши на языке: {{language}}.",
		emptyOutputPlaceholder: "(нет текстового вывода ассистента)",
		taskFinishedNote: "Задача завершена.",
		reviewCheckpointQuestion: "Хочешь что-то добавить перед тем, как Критик проведёт ревью?",
	},
	"zh-CN": {
		taskHeader: "# 另一个代理正在执行的任务",
		outputHeader: "# 其输出",
		clarificationHeader: "# 用户补充说明",
		userQueryHeader: "# 用户请求",
		critiqueHeader: "# 代理评审意见",
		criticTask:
			"你在同一个工作目录中。验证实现的正确性。{{handoffInstruction}}{{completionInstruction}}{{clarityInstruction}}",
		formulateTask:
			"你在同一个工作目录中。根据此请求为另一个编码代理制定任务（之后验证其输出），如果无需执行任何操作则调用 finish_task。{{handoffInstruction}}{{completionInstruction}}{{clarityInstruction}}",
		formulateNext: "根据此请求为另一个编码代理制定任务，如果无需执行任何操作则调用 finish_task。",
		handoffInstruction:
			"使用 submit_followup 发送给另一个代理的下一条指令；可选的评审说明放在 review 中。",
		completionInstruction: "当任务完成时，调用 finish_task 并在 summary 中提供简短的完成消息。",
		clarityInstruction: "保持表达清晰，但尽量简洁。",
		actorLanguageInstruction: "请使用简体中文回复。",
		criticRespondInLanguage: "请使用简体中文作为工作语言并编写 review。",
		criticActorFacingLanguage: "发给另一个代理的 prompt 请使用{{language}}编写。",
		criticMixedLanguage:
			"请使用简体中文作为工作语言并编写 review，但发给另一个代理的 prompt 请使用{{language}}编写。",
		emptyOutputPlaceholder: "(无助手文本输出)",
		taskFinishedNote: "任务已完成。",
		reviewCheckpointQuestion: "在 Critic 审查之前，还有什么要补充的吗？",
	},
	es: {
		taskHeader: "# Tarea que realiza el otro agente",
		outputHeader: "# Su salida",
		clarificationHeader: "# Aclaración del usuario",
		userQueryHeader: "# Consulta del usuario",
		critiqueHeader: "# Crítica del agente",
		criticTask:
			"Estás en el mismo directorio de trabajo. Verifica la corrección de la implementación. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"Estás en el mismo directorio de trabajo. Formula la tarea para el otro agente de programación a partir de esta consulta (después verifica su salida), o llama a finish_task si no hay nada que hacer. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"Formula la tarea para el otro agente de programación a partir de esta consulta, o llama a finish_task si no hay nada que hacer.",
		handoffInstruction:
			"Usa submit_followup para la siguiente instrucción del otro agente; pon las notas de revisión opcionales en review.",
		completionInstruction:
			"Cuando la tarea esté terminada, llama a finish_task con un mensaje breve de finalización en summary.",
		clarityInstruction: "Mantenlo claro, pero simplifica tanto como sea posible.",
		actorLanguageInstruction: "Responde en español.",
		criticRespondInLanguage: "Usa el español como idioma de trabajo y escribe review en español.",
		criticActorFacingLanguage: "Escribe prompt para el otro agente en {{language}}.",
		criticMixedLanguage:
			"Usa el español como idioma de trabajo y para review, pero escribe prompt para el otro agente en {{language}}.",
		emptyOutputPlaceholder: "(sin salida de texto del asistente)",
		taskFinishedNote: "Tarea terminada.",
		reviewCheckpointQuestion: "¿Algo que añadir antes de que el Crítico revise?",
	},
	pt: {
		taskHeader: "# Tarefa que o outro agente está executando",
		outputHeader: "# Sua saída",
		clarificationHeader: "# Esclarecimento do usuário",
		userQueryHeader: "# Consulta do usuário",
		critiqueHeader: "# Crítica do agente",
		criticTask:
			"Você está no mesmo diretório de trabalho. Verifique a correção da implementação. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"Você está no mesmo diretório de trabalho. Formule a tarefa para o outro agente de programação a partir desta consulta (depois verifique sua saída), ou chame finish_task se nada precisar ser feito. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"Formule a tarefa para o outro agente de programação a partir desta consulta, ou chame finish_task se nada precisar ser feito.",
		handoffInstruction:
			"Use submit_followup para a próxima instrução do outro agente; coloque notas opcionais de revisão em review.",
		completionInstruction:
			"Quando a tarefa estiver concluída, chame finish_task com uma mensagem curta de conclusão em summary.",
		clarityInstruction: "Mantenha a clareza, mas simplifique o máximo possível.",
		actorLanguageInstruction: "Responda em português.",
		criticRespondInLanguage:
			"Use o português como idioma de trabalho e escreva review em português.",
		criticActorFacingLanguage: "Escreva prompt para o outro agente em {{language}}.",
		criticMixedLanguage:
			"Use o português como idioma de trabalho e para review, mas escreva prompt para o outro agente em {{language}}.",
		emptyOutputPlaceholder: "(sem saída de texto do assistente)",
		taskFinishedNote: "Tarefa concluída.",
		reviewCheckpointQuestion: "Algo a acrescentar antes de o Crítico revisar?",
	},
	fr: {
		taskHeader: "# Tâche effectuée par l'autre agent",
		outputHeader: "# Sa sortie",
		clarificationHeader: "# Précision de l'utilisateur",
		userQueryHeader: "# Requête de l'utilisateur",
		critiqueHeader: "# Critique de l'agent",
		criticTask:
			"Tu es dans le même répertoire de travail. Vérifie l'exactitude de l'implémentation. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"Tu es dans le même répertoire de travail. Formule la tâche pour l'autre agent de codage à partir de cette requête (puis vérifie sa sortie), ou appelle finish_task s'il n'y a rien à faire. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"Formule la tâche pour l'autre agent de codage à partir de cette requête, ou appelle finish_task s'il n'y a rien à faire.",
		handoffInstruction:
			"Utilise submit_followup pour la prochaine instruction destinée à l'autre agent ; place les notes de revue facultatives dans review.",
		completionInstruction:
			"Lorsque la tâche est terminée, appelle finish_task avec un court message de fin dans summary.",
		clarityInstruction: "Reste clair, mais simplifie autant que possible.",
		actorLanguageInstruction: "Réponds en français.",
		criticRespondInLanguage:
			"Utilise le français comme langue de travail et rédige review en français.",
		criticActorFacingLanguage: "Rédige prompt destiné à l'autre agent en {{language}}.",
		criticMixedLanguage:
			"Utilise le français comme langue de travail et pour review, mais rédige prompt destiné à l'autre agent en {{language}}.",
		emptyOutputPlaceholder: "(aucune sortie texte de l'assistant)",
		taskFinishedNote: "Tâche terminée.",
		reviewCheckpointQuestion: "Quelque chose à ajouter avant que le Critique n'examine ?",
	},
	de: {
		taskHeader: "# Aufgabe des anderen Agenten",
		outputHeader: "# Seine Ausgabe",
		clarificationHeader: "# Klarstellung des Benutzers",
		userQueryHeader: "# Benutzeranfrage",
		critiqueHeader: "# Agenten-Kritik",
		criticTask:
			"Du befindest dich im selben Arbeitsverzeichnis. Überprüfe die Korrektheit der Implementierung. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"Du befindest dich im selben Arbeitsverzeichnis. Formuliere aus dieser Anfrage die Aufgabe für den anderen Coding-Agenten (überprüfe danach dessen Ausgabe), oder rufe finish_task auf, falls nichts zu tun ist. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"Formuliere aus dieser Anfrage die Aufgabe für den anderen Coding-Agenten, oder rufe finish_task auf, falls nichts zu tun ist.",
		handoffInstruction:
			"Verwende submit_followup für die nächste Anweisung an den anderen Agenten; schreibe optionale Review-Notizen in review.",
		completionInstruction:
			"Wenn die Aufgabe abgeschlossen ist, rufe finish_task mit einer kurzen Abschlussnachricht in summary auf.",
		clarityInstruction: "Formuliere klar, aber vereinfache so weit wie möglich.",
		actorLanguageInstruction: "Antworte auf Deutsch.",
		criticRespondInLanguage: "Verwende Deutsch als Arbeitssprache und schreibe review auf Deutsch.",
		criticActorFacingLanguage: "Verfasse prompt für den anderen Agenten auf {{language}}.",
		criticMixedLanguage:
			"Verwende Deutsch als Arbeitssprache und für review, aber verfasse prompt für den anderen Agenten auf {{language}}.",
		emptyOutputPlaceholder: "(keine Textausgabe des Assistenten)",
		taskFinishedNote: "Aufgabe abgeschlossen.",
		reviewCheckpointQuestion: "Möchtest du vor dem Review des Kritikers noch etwas hinzufügen?",
	},
	ja: {
		taskHeader: "# 別のエージェントが実行中のタスク",
		outputHeader: "# その出力",
		clarificationHeader: "# ユーザーからの補足",
		userQueryHeader: "# ユーザーのクエリ",
		critiqueHeader: "# エージェントの批評",
		criticTask:
			"同じ作業ディレクトリにいます。実装の正確性を確認してください。{{handoffInstruction}}{{completionInstruction}}{{clarityInstruction}}",
		formulateTask:
			"同じ作業ディレクトリにいます。このクエリから別のコーディングエージェント向けのタスクを作成してください（その後、出力を確認してください）。何もする必要がなければ finish_task を呼び出してください。{{handoffInstruction}}{{completionInstruction}}{{clarityInstruction}}",
		formulateNext:
			"このクエリから別のコーディングエージェント向けのタスクを作成するか、何もする必要がなければ finish_task を呼び出してください。",
		handoffInstruction:
			"別のエージェントへの次の指示には submit_followup を使用し、任意のレビューメモは review に入れてください。",
		completionInstruction:
			"タスクが完了したら、summary に短い完了メッセージを添えて finish_task を呼び出してください。",
		clarityInstruction: "明確さを保ちつつ、可能な限り簡潔にしてください。",
		actorLanguageInstruction: "日本語で応答してください。",
		criticRespondInLanguage: "作業言語には日本語を使用し、review は日本語で記述してください。",
		criticActorFacingLanguage:
			"もう一方のエージェント向けの prompt は {{language}} で記述してください。",
		criticMixedLanguage:
			"作業言語と review には日本語を使用し、もう一方のエージェント向けの prompt は {{language}} で記述してください。",
		emptyOutputPlaceholder: "(アシスタントのテキスト出力なし)",
		taskFinishedNote: "タスクが完了しました。",
		reviewCheckpointQuestion: "クリティックのレビュー前に追加したいことはありますか？",
	},
	ko: {
		taskHeader: "# 다른 에이전트가 수행 중인 작업",
		outputHeader: "# 에이전트 출력",
		clarificationHeader: "# 사용자 추가 설명",
		userQueryHeader: "# 사용자 요청",
		critiqueHeader: "# 에이전트 비평",
		criticTask:
			"같은 작업 디렉터리에 있습니다. 구현의 정확성을 검증하세요. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"같은 작업 디렉터리에 있습니다. 이 요청을 바탕으로 다른 코딩 에이전트에게 줄 작업을 구체화하세요(이후 출력을 검증하세요). 할 작업이 없다면 finish_task를 호출하세요. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"이 요청을 바탕으로 다른 코딩 에이전트에게 줄 작업을 구체화하거나, 할 작업이 없다면 finish_task를 호출하세요.",
		handoffInstruction:
			"다른 에이전트에게 줄 다음 지시에는 submit_followup을 사용하고, 선택적인 리뷰 메모는 review에 넣으세요.",
		completionInstruction:
			"작업이 완료되면 summary에 짧은 완료 메시지를 담아 finish_task를 호출하세요.",
		clarityInstruction: "명확하게 작성하되 가능한 한 단순하게 유지하세요.",
		actorLanguageInstruction: "한국어로 응답하세요.",
		criticRespondInLanguage: "작업 언어로 한국어를 사용하고 review는 한국어로 작성하세요.",
		criticActorFacingLanguage: "다른 에이전트에게 전달할 prompt는 {{language}} 언어로 작성하세요.",
		criticMixedLanguage:
			"작업 언어와 review에는 한국어를 사용하되, 다른 에이전트에게 전달할 prompt는 {{language}} 언어로 작성하세요.",
		emptyOutputPlaceholder: "(어시스턴트 텍스트 출력 없음)",
		taskFinishedNote: "작업이 완료되었습니다.",
		reviewCheckpointQuestion: "비평가의 검토 전에 추가할 내용이 있나요?",
	},
	ar: {
		taskHeader: "# المهمة التي ينفذها الوكيل الآخر",
		outputHeader: "# مخرجاته",
		clarificationHeader: "# توضيح المستخدم",
		userQueryHeader: "# طلب المستخدم",
		critiqueHeader: "# نقد الوكيل",
		criticTask:
			"أنت في نفس مجلد العمل. تحقق من صحة التنفيذ. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"أنت في نفس مجلد العمل. صُغ المهمة لوكيل البرمجة الآخر بناءً على هذا الطلب (ثم تحقق من مخرجاته)، أو استدعِ finish_task إذا لم يكن هناك ما يلزم فعله. {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"صُغ المهمة لوكيل البرمجة الآخر بناءً على هذا الطلب، أو استدعِ finish_task إذا لم يكن هناك ما يلزم فعله.",
		handoffInstruction:
			"استخدم submit_followup للتعليمة التالية الموجهة للوكيل الآخر، وضع ملاحظات المراجعة الاختيارية في review.",
		completionInstruction: "عند اكتمال المهمة، استدعِ finish_task مع رسالة إكمال قصيرة في summary.",
		clarityInstruction: "اجعل كلامك واضحًا، ولكن بسّطه قدر الإمكان.",
		actorLanguageInstruction: "أجب باللغة العربية.",
		criticRespondInLanguage: "استخدم اللغة العربية كلغة عمل واكتب review باللغة العربية.",
		criticActorFacingLanguage: "اكتب prompt الموجه للوكيل الآخر باللغة: {{language}}.",
		criticMixedLanguage:
			"استخدم اللغة العربية كلغة عمل ولحقل review، ولكن اكتب prompt الموجه للوكيل الآخر باللغة: {{language}}.",
		emptyOutputPlaceholder: "(لا توجد مخرجات نصية من المساعد)",
		taskFinishedNote: "اكتملت المهمة.",
		reviewCheckpointQuestion: "هل تريد إضافة شيء قبل أن يراجع الناقد؟",
	},
	hi: {
		taskHeader: "# दूसरे एजेंट द्वारा किया जा रहा कार्य",
		outputHeader: "# उसका आउटपुट",
		clarificationHeader: "# उपयोगकर्ता स्पष्टीकरण",
		userQueryHeader: "# उपयोगकर्ता प्रश्न",
		critiqueHeader: "# एजेंट समीक्षा",
		criticTask:
			"आप उसी कार्यशील निर्देशिका में हैं। कार्यान्वयन की शुद्धता सत्यापित करें। {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateTask:
			"आप उसी कार्यशील निर्देशिका में हैं। इस प्रश्न से दूसरे कोडिंग एजेंट के लिए कार्य तैयार करें (इसके बाद उसके आउटपुट को सत्यापित करें), या यदि कुछ करने की आवश्यकता नहीं है तो finish_task कॉल करें। {{handoffInstruction}} {{completionInstruction}} {{clarityInstruction}}",
		formulateNext:
			"इस प्रश्न से दूसरे कोडिंग एजेंट के लिए कार्य तैयार करें, या यदि कुछ करने की आवश्यकता नहीं है तो finish_task कॉल करें।",
		handoffInstruction:
			"दूसरे एजेंट के अगले निर्देश के लिए submit_followup का उपयोग करें; वैकल्पिक समीक्षा टिप्पणियाँ review में रखें।",
		completionInstruction:
			"जब कार्य पूरा हो जाए, तो summary में एक संक्षिप्त समापन संदेश के साथ finish_task कॉल करें।",
		clarityInstruction: "इसे स्पष्ट रखें, लेकिन जितना संभव हो उतना सरल रखें।",
		actorLanguageInstruction: "हिन्दी में उत्तर दें।",
		criticRespondInLanguage: "कार्य भाषा के रूप में हिन्दी का उपयोग करें और review हिन्दी में लिखें।",
		criticActorFacingLanguage: "दूसरे एजेंट के लिए prompt {{language}} में लिखें।",
		criticMixedLanguage:
			"कार्य भाषा और review के लिए हिन्दी का उपयोग करें, लेकिन दूसरे एजेंट के लिए prompt {{language}} में लिखें।",
		emptyOutputPlaceholder: "(सहायक का कोई टेक्स्ट आउटपुट नहीं)",
		taskFinishedNote: "कार्य पूरा हुआ।",
		reviewCheckpointQuestion: "आलोचक के रिव्यू से पहले कुछ जोड़ना है?",
	},
};
